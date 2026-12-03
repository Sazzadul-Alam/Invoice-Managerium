// Invoices tab: create invoice + history (search, filter, paging, preview, print/PDF, batch).
import 'dart:async';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'core.dart';
import 'owner.dart' show loadShop, loadProducts;
import 'receipt.dart';

class InvoicesTab extends StatefulWidget {
  const InvoicesTab({super.key});
  @override
  State<InvoicesTab> createState() => _InvoicesTabState();
}

class _InvoicesTabState extends State<InvoicesTab> with SingleTickerProviderStateMixin {
  late final tabs = TabController(length: 2, vsync: this);
  Map? shop;
  List<Map> products = [];
  String paper = '58mm';

  // create
  final cName = TextEditingController(), cPhone = TextEditingController(), cEmail = TextEditingController(), cAddr = TextEditingController();
  final search = TextEditingController(), discount = TextEditingController(), delivery = TextEditingController(), advance = TextEditingController(), notes = TextEditingController();
  DateTime date = DateTime.now();
  List<Map> cart = [];
  String discountType = 'flat';
  bool deliveryPaid = false, saving = false, showErrors = false;
  Map? editing; // invoice being edited (null = creating)

  // history
  List<Map> invoices = [];
  bool loadingHistory = false;
  int page = 1, pageSize = 20, totalPages = 1; // web: pages of 20 / 30 / 50
  String statusFilter = 'all', query = '';
  DateTimeRange? range;
  Timer? _debounce;
  Map stats = {};
  final selected = <String>{};
  bool get selecting => selected.isNotEmpty;
  final scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    PrinterPrefs.paper().then((p) => paper = p);
    tabs.addListener(() {
      if (tabs.index == 1 && !tabs.indexIsChanging) loadHistory();
      setState(() {});
    });
    () async {
      shop = await loadShop();
      products = await loadProducts(shop?['_id']);
      if (mounted) setState(() {});
    }();
  }

  // ── totals ────────────────────────────────────────────────────────────────
  double get subtotal => cart.fold(0.0, (a, c) => a + (c['price'] as num) * (c['qty'] as int));
  double get dv => double.tryParse(discount.text) ?? 0;
  double get discountAmount => discountType == 'percentage' ? subtotal * dv / 100 : dv;
  double get deliveryNum => double.tryParse(delivery.text) ?? 0;
  double get advanceNum => double.tryParse(advance.text) ?? 0;
  double get grandTotal {
    final g = subtotal - discountAmount + (deliveryPaid ? 0 : deliveryNum) - advanceNum;
    return g < 0 ? 0 : g;
  }

  void addToCart(Map p) => setState(() {
        cart.add({'id': UniqueKey().toString(), 'productId': p['_id'], 'name': p['name'], 'price': p['price'], 'qty': 1, 'variety': ''});
        search.clear();
      });

  Future<void> save({bool print = false}) async {
    if (!online.value) return toast(context, 'Internet required to create invoice', error: true);
    if (shop == null) return toast(context, 'No active shop found. Please complete shop setup.', error: true);
    if (cart.isEmpty) return toast(context, 'Please add at least one item to the invoice', error: true);
    final pe = phoneError(cPhone.text);
    if (cName.text.trim().isEmpty || cAddr.text.trim().isEmpty || pe != null) {
      setState(() => showErrors = true);
      return toast(context, cName.text.trim().isEmpty || cAddr.text.trim().isEmpty ? 'Customer name, phone and address are required' : pe!, error: true);
    }
    final now = DateTime.now();
    final d = DateTime(date.year, date.month, date.day, now.hour, now.minute, now.second);
    setState(() => saving = true);
    try {
      final body = {
        'customerName': cName.text.trim(), 'customerPhone': cPhone.text.trim(), 'customerEmail': cEmail.text.trim(), 'customerAddress': cAddr.text.trim(),
        'items': [
          for (final c in cart)
            {'name': (c['variety'] as String).trim().isEmpty ? c['name'] : '${c['name']} (${(c['variety'] as String).trim()})', 'quantity': c['qty'], 'unitPrice': c['price']}
        ],
        'discountType': discountType, 'discount': dv, 'deliveryCharge': deliveryNum, 'isDeliveryPaid': deliveryPaid, 'advanceAmount': advanceNum,
        'notes': notes.text.trim(), 'date': d.toUtc().toIso8601String(),
        if (print) 'status': 'printed' else if (editing == null) 'status': 'issued',
      };
      final r = editing == null
          ? await Api.post('/invoice/shop/${shop!['_id']}', body)
          : await Api.put('/invoice/shop/${shop!['_id']}/${editing!['_id']}', body);
      final created = Map.from(r['invoice']);
      if (!mounted) return;
      toast(context, editing == null ? 'Invoice #${created['invoiceNumber']} created!' : 'Invoice #${created['invoiceNumber']} updated!');
      resetForm();
      tabs.animateTo(1);
      loadHistory();
      if (print) printDialog([created]);
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  /// Web rule: one or more numbers separated by commas/spaces, each exactly 11 digits.
  String? phoneError(String v) {
    final phones = v.split(RegExp(r'[,\s]+')).where((p) => p.isNotEmpty).toList();
    if (phones.isEmpty) return 'Customer phone is required';
    if (phones.any((p) => !RegExp(r'^\d{11}$').hasMatch(p))) return 'Each phone number must be exactly 11 digits (separate with commas)';
    return null;
  }

  void resetForm() => setState(() {
        for (final c in [cName, cPhone, cEmail, cAddr, discount, delivery, advance, notes]) { c.clear(); }
        cart = [];
        deliveryPaid = false;
        discountType = 'flat';
        date = DateTime.now();
        editing = null;
        showErrors = false;
      });

  String _num(dynamic v) => v == null || v == 0 ? '' : (v is num && v == v.roundToDouble() ? '${v.toInt()}' : '$v');

  /// Loads an existing invoice into the form (web: edit from history).
  void startEdit(Map inv) {
    setState(() {
      editing = inv;
      showErrors = false;
      cName.text = inv['customerName'] ?? '';
      cPhone.text = inv['customerPhone'] ?? '';
      cEmail.text = inv['customerEmail'] ?? '';
      cAddr.text = inv['customerAddress'] ?? '';
      date = DateTime.tryParse('${inv['invoiceDate'] ?? inv['createdAt']}')?.toLocal() ?? DateTime.now();
      discountType = inv['discountType'] ?? 'flat';
      discount.text = _num(inv['discount']);
      delivery.text = _num(inv['deliveryCharge']);
      advance.text = _num(inv['advanceAmount']);
      deliveryPaid = inv['isDeliveryPaid'] == true;
      notes.text = inv['notes'] ?? '';
      final itemRe = RegExp(r'^(.*) \(([^)]*)\)$');
      cart = [
        for (final it in (inv['items'] as List? ?? []))
          {
            'id': UniqueKey().toString(),
            'name': itemRe.firstMatch('${it['name']}')?.group(1) ?? '${it['name']}',
            'price': it['unitPrice'] ?? 0,
            'qty': (it['quantity'] as num?)?.toInt() ?? 1,
            'variety': itemRe.firstMatch('${it['name']}')?.group(2) ?? '',
          },
      ];
    });
    tabs.animateTo(0);
  }

  // ── history ───────────────────────────────────────────────────────────────
  /// Loads one page. Search / filter changes call it without [to], which goes back to page 1.
  /// Selection is per page, so it is cleared on every load.
  Future<void> loadHistory({int to = 1}) async {
    if (shop == null) return;
    setState(() {
      loadingHistory = true;
      selected.clear();
    });
    try {
      final status = statusFilter == 'all' ? '' : '&status=${Uri.encodeComponent(statusFilter)}';
      final f = DateFormat('yyyy-MM-dd');
      final q = query.trim().isEmpty ? '' : '&search=${Uri.encodeComponent(query.trim())}';
      final dr = range == null ? '' : '&dateFrom=${f.format(range!.start)}&dateTo=${f.format(range!.end)}';
      final r = await Api.get('/invoice/shop/${shop!['_id']}?page=$to&limit=$pageSize$status$q$dr');
      final list = ((r['invoices'] as List?) ?? []).cast<Map>();
      final total = r['total'] is num ? (r['total'] as num).toInt() : list.length;
      invoices = list;
      page = to;
      totalPages = total == 0 ? 1 : (total / pageSize).ceil();
      try {
        stats = (await Api.get('/invoice/shop/${shop!['_id']}/stats'))['stats'] ?? {};
      } catch (_) {}
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    }
    if (mounted) setState(() => loadingHistory = false);
  }

  void goToPage(int p) {
    if (scroll.hasClients) scroll.jumpTo(0);
    loadHistory(to: p);
  }

  List<Map> get selectedInvoices => invoices.where((i) => selected.contains(i['_id'])).toList();

  Future<void> exportImages(List<Map> invs) async {
    paper = await PrinterPrefs.paper();
    if (!mounted) return;
    toast(context, invs.length == 1 ? 'Preparing image...' : 'Preparing ${invs.length} images...');
    try {
      await shareImages(texts(invs), [for (final i in invs) 'Invoice-${i['invoiceNumber']}.png'], paper);
      if (mounted) setState(selected.clear);
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    }
  }

  String fmtDate(Map inv) => DateFormat('dd MMM yyyy').format(DateTime.tryParse('${inv['invoiceDate'] ?? inv['createdAt']}')?.toLocal() ?? DateTime.now());

  Future<void> patchStatus(Map inv, String status) async {
    if (!online.value) return toast(context, 'Internet required', error: true);
    try {
      await Api.patch('/invoice/shop/${shop!['_id']}/${inv['_id']}', {'status': status});
      setState(() => inv['status'] = status);
      if (status == 'paid' && mounted) toast(context, 'Invoice #${inv['invoiceNumber']} marked as Paid!');
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    }
  }

  Future<void> deleteInvoice(Map inv) async {
    if (!online.value) return toast(context, 'Internet required', error: true);
    if (!await confirm(context, 'Delete Invoice', 'Are you sure you want to delete invoice #${inv['invoiceNumber']}?', ok: 'Delete', danger: true)) return;
    try {
      await Api.delete('/invoice/shop/${shop!['_id']}/${inv['_id']}');
      if (mounted) toast(context, 'Invoice deleted');
      selected.remove(inv['_id']);
      loadHistory(to: invoices.length == 1 && page > 1 ? page - 1 : page);
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    }
  }

  // ── printing ──────────────────────────────────────────────────────────────
  List<String> texts(List<Map> invs) => [for (final i in invs) receiptText(receiptData(i, shop, fmtDate(i)), paper)];

  Future<void> printDialog(List<Map> invs) async {
    paper = await PrinterPrefs.paper();
    if (!mounted) return;
    final choice = await showModalBottomSheet<String>(
      context: context,
      builder: (_) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(title: Text(invs.length == 1 ? 'Print #${invs.first['invoiceNumber']}' : 'Print ${invs.length} invoices', style: headline(16))),
          ListTile(leading: const Icon(Icons.bluetooth), title: const Text('POS thermal printer (Bluetooth)'), onTap: () => Navigator.pop(context, 'bt')),
          ListTile(leading: const Icon(Icons.print_outlined), title: const Text('System print'), onTap: () => Navigator.pop(context, 'sys')),
          ListTile(leading: const Icon(Icons.picture_as_pdf_outlined), title: const Text('Share as PDF'), onTap: () => Navigator.pop(context, 'pdf')),
        ]),
      ),
    );
    if (choice == null || !mounted) return;
    final t = texts(invs);
    try {
      if (choice == 'bt') {
        toast(context, 'Printing receipt...');
        await printBluetooth(t);
      } else if (choice == 'sys') {
        await systemPrint(t, paper, 'invoice');
      } else {
        await sharePdf(t, paper, invs.length == 1 ? 'invoice-${invs.first['invoiceNumber']}.pdf' : 'invoices.pdf');
      }
      if (choice != 'pdf') {
        for (final i in invs.where((i) => i['status'] != 'printed')) { patchStatus(i, 'printed'); }
      }
      if (mounted) setState(selected.clear);
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    }
  }

  void preview(Map inv) {
    showDialog(
      context: context,
      builder: (_) => AlertDialog(
        title: Text('Invoice #${inv['invoiceNumber']}'),
        content: SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: SingleChildScrollView(child: Text(texts([inv]).first, style: const TextStyle(fontFamily: 'monospace', fontSize: 11))),
        ),
        actions: [
          IconButton(tooltip: 'Delete', icon: const Icon(Icons.delete_outline, color: kError), onPressed: () { Navigator.pop(context); deleteInvoice(inv); }),
          IconButton(tooltip: 'Edit', icon: const Icon(Icons.edit_outlined, color: kPrimary), onPressed: () { Navigator.pop(context); startEdit(inv); }),
          IconButton(tooltip: 'Export as image', icon: const Icon(Icons.image_outlined, color: kPrimary), onPressed: () { Navigator.pop(context); exportImages([inv]); }),
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Close')),
          FilledButton.icon(
            onPressed: () { Navigator.pop(context); printDialog([inv]); },
            icon: const Icon(Icons.print, size: 18),
            label: const Text('Print'),
          ),
        ],
      ),
    );
  }

  // ── UI ────────────────────────────────────────────────────────────────────
  @override
  Widget build(BuildContext context) => Column(children: [
        Material(color: Colors.white, child: TabBar(controller: tabs, labelColor: kPrimary, indicatorColor: kPrimary, tabs: const [Tab(text: 'Create Invoice'), Tab(text: 'History')])),
        Expanded(child: TabBarView(controller: tabs, children: [createView(), historyView()])),
      ]);

  Widget createView() {
    final q = search.text.trim().toLowerCase();
    final matches = q.isEmpty ? <Map>[] : products.where((p) => '${p['name']}'.toLowerCase().contains(q)).take(8).toList();
    String? req(TextEditingController c, String label) => showErrors && c.text.trim().isEmpty ? '$label is required' : null;
    void recheck(String _) { if (showErrors) setState(() {}); }
    return ListView(padding: const EdgeInsets.all(16), children: [
      if (editing != null)
        AppCard(
          padding: const EdgeInsets.fromLTRB(14, 6, 6, 6),
          child: Row(children: [
            const Icon(Icons.edit_note, color: kPrimary),
            const SizedBox(width: 8),
            Expanded(child: Text('Editing #${editing!['invoiceNumber']}', style: const TextStyle(fontWeight: FontWeight.w700))),
            TextButton(onPressed: resetForm, child: const Text('Cancel')),
          ]),
        ),
      AppCard(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Customer', style: headline(16)), const SizedBox(height: 10),
        Field('Name *', cName, hint: 'e.g. John Doe', error: req(cName, 'Customer name'), onChanged: recheck),
        Field('Phone *', cPhone, keyboard: TextInputType.phone, hint: '01XXXXXXXXX or 01XXX…, 01XXX…', error: showErrors ? phoneError(cPhone.text) : null, onChanged: recheck),
        Field('Email (optional)', cEmail, keyboard: TextInputType.emailAddress),
        Field('Address *', cAddr, hint: 'e.g. 123 Street, Dhaka', error: req(cAddr, 'Customer address'), onChanged: recheck),
        OutlinedButton.icon(
          icon: const Icon(Icons.calendar_today, size: 16),
          label: Text('Date: ${DateFormat('dd MMM yyyy').format(date)}'),
          onPressed: () async {
            final d = await showDatePicker(context: context, initialDate: date, firstDate: DateTime(2020), lastDate: DateTime.now().add(const Duration(days: 365)));
            if (d != null) setState(() => date = d);
          },
        ),
      ])),
      AppCard(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Items', style: headline(16)), const SizedBox(height: 10),
        Field('Search products to add', search, onChanged: (_) => setState(() {})),
        for (final p in matches)
          ListTile(dense: true, title: Text(p['name'] ?? ''), trailing: Text(taka(p['price'] ?? 0)), leading: const Icon(Icons.add_circle_outline, color: kPrimary), onTap: () => addToCart(p)),
        if (cart.isEmpty) const Text('No items yet', style: TextStyle(color: kOutline)),
        for (final c in cart)
          Container(
            margin: const EdgeInsets.only(top: 8), padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(color: kSurfaceLow, borderRadius: BorderRadius.circular(10)),
            child: Column(children: [
              Row(children: [
                Expanded(child: Text('${c['name']}', style: const TextStyle(fontWeight: FontWeight.w600))),
                Text(taka((c['price'] as num) * (c['qty'] as int)), style: const TextStyle(color: kPrimary, fontWeight: FontWeight.w700)),
              ]),
              Row(children: [
                IconButton(icon: const Icon(Icons.remove_circle_outline), onPressed: () => setState(() { c['qty'] = (c['qty'] as int) - 1; if (c['qty'] == 0) cart.remove(c); })),
                Text('${c['qty']}', style: const TextStyle(fontWeight: FontWeight.w700)),
                IconButton(icon: const Icon(Icons.add_circle_outline), onPressed: () => setState(() => c['qty'] = (c['qty'] as int) + 1)),
                Expanded(child: TextFormField(key: ValueKey(c['id']), initialValue: c['variety'], decoration: const InputDecoration(hintText: 'Size / color', isDense: true), onChanged: (v) => c['variety'] = v)),
              ]),
            ]),
          ),
      ])),
      AppCard(child: Column(children: [
        Row(children: [
          Expanded(child: Field('Discount', discount, keyboard: TextInputType.number, onChanged: (_) => setState(() {}))),
          const SizedBox(width: 10),
          SegmentedButton<String>(
            segments: const [ButtonSegment(value: 'flat', label: Text('৳')), ButtonSegment(value: 'percentage', label: Text('%'))],
            selected: {discountType},
            onSelectionChanged: (s) => setState(() => discountType = s.first),
          ),
        ]),
        Field('Delivery charge', delivery, keyboard: TextInputType.number, onChanged: (_) => setState(() {})),
        SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Delivery already paid'), value: deliveryPaid, onChanged: (v) => setState(() => deliveryPaid = v)),
        Field('Advance paid', advance, keyboard: TextInputType.number, onChanged: (_) => setState(() {})),
        Field('Notes', notes, maxLines: 2),
        const Divider(),
        _row('Subtotal', taka(subtotal)),
        if (discountAmount > 0) _row('Discount', '-${taka(discountAmount)}'),
        if (deliveryNum > 0) _row('Delivery', deliveryPaid ? 'PAID' : '+${taka(deliveryNum)}'),
        if (advanceNum > 0) _row('Advance', '-${taka(advanceNum)}'),
        _row('Grand Total', taka(grandTotal), bold: true),
      ])),
      Busy(editing == null ? 'Save Invoice' : 'Update Invoice', loading: saving, onPressed: save),
      const SizedBox(height: 8),
      OutlinedButton.icon(onPressed: saving ? null : () => save(print: true), icon: const Icon(Icons.print), label: Text(editing == null ? 'Save & Print' : 'Update & Print')),
      const SizedBox(height: 24),
    ]);
  }

  Widget _row(String l, String v, {bool bold = false}) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 3),
        child: Row(children: [Expanded(child: Text(l, style: TextStyle(fontWeight: bold ? FontWeight.w700 : null))), Text(v, style: TextStyle(fontWeight: bold ? FontWeight.w800 : FontWeight.w600, fontSize: bold ? 18 : 14, color: bold ? kPrimary : null))]),
      );

  Widget historyView() {
    final list = invoices; // search + date range are applied by the server
    final df = DateFormat('dd MMM');
    final all = invoices.isNotEmpty && selected.length == invoices.length;
    // Android back leaves selection mode first.
    return PopScope(
      canPop: !selecting,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) setState(selected.clear);
      },
      child: Column(children: [
      Expanded(
        child: RefreshIndicator(
          color: kPrimary,
          onRefresh: () => loadHistory(to: page),
          child: ListView(controller: scroll, physics: const AlwaysScrollableScrollPhysics(), padding: const EdgeInsets.all(16), children: [
            Row(children: [
              for (final s in [('Total', stats['total']), ('Paid', stats['paid']), ('Issued', stats['issued']), ('Revenue', stats['revenue'])])
                Expanded(child: AppCard(padding: const EdgeInsets.all(8), child: Column(children: [Text('${s.$2 ?? 0}', style: headline(16, kPrimary)), Text(s.$1, style: const TextStyle(fontSize: 11, color: kOutline))]))),
            ]),
            TextField(
              decoration: const InputDecoration(hintText: 'Search by name, phone, invoice number...', prefixIcon: Icon(Icons.search)),
              onChanged: (v) {
                query = v;
                _debounce?.cancel();
                _debounce = Timer(const Duration(milliseconds: 400), loadHistory);
              },
            ),
            const SizedBox(height: 8),
            Row(children: [
              Expanded(
                child: OutlinedButton.icon(
                  icon: const Icon(Icons.calendar_today, size: 16),
                  label: Text(range == null ? 'Any date' : '${df.format(range!.start)} – ${df.format(range!.end)}'),
                  onPressed: () async {
                    final r = await showDateRangePicker(context: context, firstDate: DateTime(2020), lastDate: DateTime.now().add(const Duration(days: 365)), initialDateRange: range);
                    if (r != null) {
                      range = r;
                      loadHistory();
                    }
                  },
                ),
              ),
              if (range != null)
                IconButton(
                  tooltip: 'Clear date range',
                  icon: const Icon(Icons.close),
                  onPressed: () {
                    range = null;
                    loadHistory();
                  },
                ),
            ]),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(children: [
                for (final s in ['all', 'issued', 'paid', 'printed', 'draft', 'void'])
                  Padding(
                    padding: const EdgeInsets.only(right: 6, top: 8),
                    child: ChoiceChip(label: Text(s), selected: statusFilter == s, onSelected: (_) { statusFilter = s; loadHistory(); }),
                  ),
              ]),
            ),
            const SizedBox(height: 8),
            if (loadingHistory) const Padding(padding: EdgeInsets.all(30), child: Center(child: CircularProgressIndicator(color: kPrimary))),
            if (!loadingHistory && list.isEmpty) const Padding(padding: EdgeInsets.all(30), child: Center(child: Text('No invoices found', style: TextStyle(color: kOutline)))),
            for (final inv in list) historyCard(inv),
            if (!loadingHistory && (list.isNotEmpty || totalPages > 1)) pager(),
          ]),
        ),
      ),
      if (selecting) selectionBar(all),
    ]),
    );
  }

  Widget pager() => Column(children: [
        const SizedBox(height: 4),
        Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          const Text('Per page', style: TextStyle(color: kOutline)),
          for (final n in [20, 30, 50])
            Padding(
              padding: const EdgeInsets.only(left: 6),
              child: ChoiceChip(
                label: Text('$n'),
                showCheckmark: false,
                selected: pageSize == n,
                onSelected: (_) {
                  pageSize = n;
                  goToPage(1);
                },
              ),
            ),
        ]),
        if (totalPages > 1)
          Row(children: [
            TextButton.icon(onPressed: page > 1 ? () => goToPage(page - 1) : null, icon: const Icon(Icons.chevron_left), label: const Text('Prev')),
            Expanded(child: Text('Page $page of $totalPages', textAlign: TextAlign.center, style: const TextStyle(fontWeight: FontWeight.w700))),
            TextButton.icon(
              onPressed: page < totalPages ? () => goToPage(page + 1) : null,
              iconAlignment: IconAlignment.end,
              icon: const Icon(Icons.chevron_right),
              label: const Text('Next'),
            ),
          ]),
      ]);

  Widget selectionBar(bool all) => Material(
        color: kSecContainer,
        elevation: 8,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
          child: Row(children: [
            IconButton(tooltip: 'Clear selection', icon: const Icon(Icons.close), onPressed: () => setState(selected.clear)),
            Expanded(child: Text('${selected.length} selected', style: const TextStyle(fontWeight: FontWeight.w700))),
            IconButton(
              tooltip: all ? 'Unselect all' : 'Select all',
              icon: Icon(all ? Icons.deselect : Icons.select_all, color: kPrimary),
              onPressed: () => setState(() => all ? selected.clear() : selected.addAll(invoices.map((i) => '${i['_id']}'))),
            ),
            IconButton(tooltip: 'Export as images', icon: const Icon(Icons.download, color: kPrimary), onPressed: () => exportImages(selectedInvoices)),
            IconButton.filled(tooltip: 'Print selected', icon: const Icon(Icons.print), onPressed: () => printDialog(selectedInvoices)),
          ]),
        ),
      );

  Widget historyCard(Map inv) {
    final st = '${inv['status']}';
    final on = selected.contains(inv['_id']);
    return InkWell(
      onTap: () => selecting ? setState(() => on ? selected.remove(inv['_id']) : selected.add(inv['_id'])) : preview(inv),
      onLongPress: () => setState(() => selected.add(inv['_id'])),
      child: AppCard(
        padding: const EdgeInsets.fromLTRB(14, 10, 6, 10),
        child: Row(children: [
          if (selecting) Padding(padding: const EdgeInsets.only(right: 8), child: Icon(on ? Icons.check_circle : Icons.circle_outlined, color: kPrimary)),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Text('#${inv['invoiceNumber']}', style: const TextStyle(fontWeight: FontWeight.w700)),
              const SizedBox(width: 8),
              Pill(st.toUpperCase(), variant: {'paid': 'success', 'issued': 'info', 'printed': 'primary', 'draft': 'neutral', 'void': 'error'}[st] ?? 'neutral'),
            ]),
            Text('${inv['customerName'] ?? 'Walk-in Customer'} · ${fmtDate(inv)}', style: const TextStyle(color: kOutline, fontSize: 12)),
            Text(taka(inv['grandTotal'] ?? 0), style: headline(16, kPrimary)),
          ])),
          PopupMenuButton<String>(
            onSelected: (v) {
              if (v == 'print') printDialog([inv]);
              if (v == 'paid') patchStatus(inv, 'paid');
              if (v == 'delete') deleteInvoice(inv);
              if (v == 'view') preview(inv);
              if (v == 'edit') startEdit(inv);
              if (v == 'image') exportImages([inv]);
            },
            itemBuilder: (_) => [
              const PopupMenuItem(value: 'view', child: Text('Preview')),
              const PopupMenuItem(value: 'edit', child: Text('Edit')),
              const PopupMenuItem(value: 'print', child: Text('Print / PDF')),
              const PopupMenuItem(value: 'image', child: Text('Export as image')),
              if (st != 'paid') const PopupMenuItem(value: 'paid', child: Text('Mark as Paid')),
              const PopupMenuItem(value: 'delete', child: Text('Delete', style: TextStyle(color: kError))),
            ],
          ),
        ]),
      ),
    );
  }
}
