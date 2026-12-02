// Owner shell (bottom tabs) + Products, Plans, Profile, Shop setup.
import 'dart:async';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';
import 'package:intl/intl.dart';
import 'package:image_picker/image_picker.dart';
import 'core.dart';
import 'invoices.dart';
import 'receipt.dart';

List _list(dynamic r) => (r is Map ? (r['products'] ?? r['data']) : r) as List? ?? [];

/// Shop + products helpers shared with invoices.dart
Future<Map?> loadShop() async {
  try {
    final r = await Api.get('/shop');
    final shops = r?['ownedShops'] as List? ?? [];
    if (shops.isNotEmpty) return shops.first as Map;
    return r?['shop'] as Map?;
  } catch (_) {
    return null;
  }
}

Future<List<Map>> loadProducts(String? shopId) async {
  final out = <Map>[];
  if (shopId != null) {
    try {
      out.addAll(_list(await Api.get('/product/all?shopId=$shopId')).cast<Map>());
    } catch (_) {}
  }
  try {
    final ids = out.map((p) => p['_id']).toSet();
    out.addAll(_list(await Api.get('/product/all?demoOnly=true')).cast<Map>().where((p) => !ids.contains(p['_id'])));
  } catch (_) {}
  return out;
}

class OwnerShell extends StatefulWidget {
  const OwnerShell({super.key});
  @override
  State<OwnerShell> createState() => _OwnerShellState();
}

class _OwnerShellState extends State<OwnerShell> {
  int i = 0;
  static const _titles = ['Products', 'Invoices', 'Buy Plan', 'My Profile'];

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(_titles[i]), actions: i == 0 ? null : null),
        body: Column(children: [
          const OfflineBanner(),
          Expanded(child: IndexedStack(index: i, children: const [ProductsTab(), InvoicesTab(), PlansTab(), ProfileTab()])),
        ]),
        bottomNavigationBar: NavigationBar(
          selectedIndex: i,
          onDestinationSelected: (v) => setState(() => i = v),
          destinations: const [
            NavigationDestination(icon: Icon(Icons.inventory_2_outlined), label: 'Products'),
            NavigationDestination(icon: Icon(Icons.receipt_long_outlined), label: 'Invoices'),
            NavigationDestination(icon: Icon(Icons.star_outline), label: 'Buy Plan'),
            NavigationDestination(icon: Icon(Icons.person_outline), label: 'Profile'),
          ],
        ),
      );
}

// ── Products ────────────────────────────────────────────────────────────────
// Web parity: server-side search, pages of 10, Active/Inactive status, up to 10 images.
class ProductsTab extends StatefulWidget {
  const ProductsTab({super.key});
  @override
  State<ProductsTab> createState() => _ProductsTabState();
}

class _ProductsTabState extends State<ProductsTab> {
  static const pageSize = 10;
  List<Map> products = [], demos = [];
  bool loading = true, loadingMore = false, hasMore = false;
  int page = 1, own = 0, max = 10;
  String? shopId;
  String planName = 'Free', query = '';
  bool paid = false;
  Timer? _debounce;
  final scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    scroll.addListener(() {
      if (scroll.position.pixels > scroll.position.maxScrollExtent - 200 && hasMore && !loadingMore && !loading) fetch(more: true);
    });
    load();
  }

  Future<void> load() async {
    try {
      shopId = (await loadShop())?['_id'];
      final sub = (await Api.get('/subscription/my'))?['subscription'];
      final plan = sub?['status'] == 'active' ? sub['planId'] : null;
      max = (plan?['maxProductsPerShop'] ?? 10) as int;
      planName = plan?['name'] ?? 'Free Plan';
      paid = ((plan?['price'] ?? 0) as num) > 0;
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    }
    await fetch();
  }

  Future<void> fetch({bool more = false}) async {
    if (shopId == null) {
      if (mounted) setState(() => loading = false);
      return;
    }
    final target = more ? page + 1 : 1;
    setState(() => more ? loadingMore = true : loading = true);
    try {
      final q = query.trim().isEmpty ? '' : '&name=${Uri.encodeComponent(query.trim())}';
      final r = await Api.get('/product/all?shopId=$shopId&page=$target&limit=$pageSize$q');
      final list = _list(r).cast<Map>();
      final total = (r?['total'] as num?)?.toInt() ?? list.length;
      if (q.isEmpty) own = total;
      page = target;
      hasMore = target * pageSize < total;
      products = more ? [...products, ...list] : list;
      // web shows demo products only to paid plans, on the first page, without a search
      if (!more) demos = paid && q.isEmpty ? _list(await Api.get('/product/all?demoOnly=true')).cast<Map>() : [];
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    }
    if (mounted) setState(() { loading = false; loadingMore = false; });
  }

  void openForm([Map? p]) {
    if (!online.value) return toast(context, 'Internet required', error: true);
    if (p == null && max != -1 && own >= max) {
      showDialog(
        context: context,
        builder: (_) => AlertDialog(
          title: const Text('Product Limit Reached'),
          content: Text('You have reached the maximum of $max products on your $planName. Please upgrade your plan in Buy Plan tab.'),
          actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('OK'))],
        ),
      );
      return;
    }
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: kBg,
      builder: (_) => _ProductForm(product: p, shopId: shopId, onSaved: () {
        toast(context, p == null ? 'Product added successfully' : 'Product updated successfully');
        fetch();
      }),
    );
  }

  Future<void> remove(Map p) async {
    if (!online.value) return toast(context, 'Internet required', error: true);
    if (!await confirm(context, 'Delete Product', 'Are you sure you want to delete "${p['name']}"?', ok: 'Delete', danger: true)) return;
    try {
      await Api.delete('/product/${p['_id']}');
      if (mounted) toast(context, 'Product deleted');
      fetch();
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    }
  }

  Widget card(Map p) {
    final demo = p['isDemo'] == true;
    final inactive = p['status'] == 'inactive';
    final v = (p['varient'] as List?)?.isNotEmpty == true ? p['varient'][0] : null;
    final stock = (p['stock'] ?? 0) as num;
    return AppCard(
      padding: const EdgeInsets.all(10),
      child: Row(children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(8),
          child: SizedBox(
            width: 56, height: 56,
            child: (p['images'] as List?)?.isNotEmpty == true
                ? Image.network(p['images'][0]['image'], fit: BoxFit.cover, errorBuilder: (_, _, _) => const Icon(Icons.image_outlined, color: kOutline))
                : Container(color: kSurfaceLow, child: const Icon(Icons.image_outlined, color: kOutline)),
          ),
        ),
        const SizedBox(width: 12),
        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Flexible(child: Text(p['name'] ?? '', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w600))),
            if (demo) ...[const SizedBox(width: 6), const Pill('DEMO', variant: 'demo')],
            if (inactive) ...[const SizedBox(width: 6), const Pill('INACTIVE', variant: 'neutral')],
          ]),
          if (v != null) Text('${v['name']}: ${v['value']}', style: const TextStyle(color: kOutline, fontSize: 12)),
          Text(taka(p['price'] ?? 0), style: const TextStyle(color: kPrimary, fontWeight: FontWeight.w700)),
          Text(stock <= 0 ? 'Out of stock' : 'Stock: $stock', style: TextStyle(color: stock <= 0 ? kError : kOutline, fontSize: 12)),
        ])),
        if (!demo) ...[
          IconButton(icon: const Icon(Icons.edit_outlined, color: kPrimary), onPressed: () => openForm(p)),
          IconButton(icon: const Icon(Icons.delete_outline, color: kError), onPressed: () => remove(p)),
        ],
      ]),
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: kBg,
        floatingActionButton: FloatingActionButton(backgroundColor: kPrimary, foregroundColor: Colors.white, onPressed: () => openForm(), child: const Icon(Icons.add)),
        body: RefreshIndicator(
          color: kPrimary,
          onRefresh: load,
          child: ListView(controller: scroll, physics: const AlwaysScrollableScrollPhysics(), padding: const EdgeInsets.all(16), children: [
            AppCard(
              child: Row(children: [
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(planName, style: headline(16)),
                  Text(max == -1 ? '$own products (unlimited)' : '$own of $max products used', style: const TextStyle(color: kOutline, fontSize: 12)),
                ])),
                if (max != -1) Pill(own >= max ? 'Limit Reached' : '${max - own} Left', variant: own >= max ? 'error' : 'primary'),
              ]),
            ),
            TextField(
              decoration: const InputDecoration(hintText: 'Search products by name...', prefixIcon: Icon(Icons.search)),
              onChanged: (v) {
                query = v;
                _debounce?.cancel();
                _debounce = Timer(const Duration(milliseconds: 400), fetch);
              },
            ),
            const SizedBox(height: 12),
            if (loading) const Padding(padding: EdgeInsets.all(30), child: Center(child: CircularProgressIndicator(color: kPrimary))),
            if (!loading && products.isEmpty && demos.isEmpty)
              Padding(
                padding: const EdgeInsets.all(40),
                child: Center(child: Text(query.isEmpty ? 'No products yet\nAdd your first product to generate invoices' : 'No products match "$query"', textAlign: TextAlign.center, style: const TextStyle(color: kOutline))),
              ),
            if (!loading) for (final p in [...products, ...demos]) card(p),
            if (loadingMore) const Center(child: Padding(padding: EdgeInsets.all(12), child: CircularProgressIndicator(color: kPrimary))),
            const SizedBox(height: 70),
          ]),
        ),
      );
}

class _ProductForm extends StatefulWidget {
  final Map? product;
  final String? shopId;
  final VoidCallback onSaved;
  const _ProductForm({this.product, this.shopId, required this.onSaved});
  @override
  State<_ProductForm> createState() => _ProductFormState();
}

class _ProductFormState extends State<_ProductForm> {
  late final name = TextEditingController(text: widget.product?['name']);
  late final price = TextEditingController(text: widget.product?['price']?.toString());
  late final buying = TextEditingController(text: widget.product?['buyingPrice']?.toString());
  late final stock = TextEditingController(text: widget.product?['stock']?.toString());
  late final desc = TextEditingController(text: widget.product?['description']);
  late String status = widget.product?['status'] ?? 'active';
  List<XFile> images = [];
  Map<String, String?> err = {};
  bool saving = false;

  Future<void> pick() async {
    final f = await ImagePicker().pickMultiImage(maxWidth: 1280, imageQuality: 75, limit: 10);
    if (f.isNotEmpty) setState(() => images = f.take(10).toList());
  }

  Future<void> save() async {
    setState(() => err = {
          'name': name.text.trim().isEmpty ? 'Product name is required' : null,
          'price': (double.tryParse(price.text.trim()) ?? 0) <= 0 ? 'Enter a valid price' : null,
          'stock': stock.text.trim().isNotEmpty && int.tryParse(stock.text.trim()) == null ? 'Stock must be a whole number' : null,
        });
    if (err.values.any((e) => e != null)) return;
    if (widget.product == null && widget.shopId == null) return toast(context, 'Please set up a shop first', error: true);
    setState(() => saving = true);
    try {
      final edit = widget.product != null;
      final fields = <String, String>{
        'name': name.text.trim(),
        'price': price.text.trim(),
        if (buying.text.trim().isNotEmpty) 'buyingPrice': buying.text.trim(),
        'stock': stock.text.trim().isEmpty ? '0' : stock.text.trim(),
        'description': desc.text.trim(),
        if (edit) 'status': status,
        if (!edit) 'shopId': widget.shopId!,
      };
      // multipart for create and edit: server field "images", up to 10 (edit appends)
      await Api.request(edit ? 'PUT' : 'POST', edit ? '/product/${widget.product!['_id']}' : '/product/create', multipart: (uri) {
        final r = http.MultipartRequest(edit ? 'PUT' : 'POST', uri)..fields.addAll(fields);
        for (final img in images) {
          r.files.add(http.MultipartFile.fromBytes('images', File(img.path).readAsBytesSync(), filename: img.name, contentType: _mime(img.name)));
        }
        return r;
      });
      if (!mounted) return;
      Navigator.pop(context);
      widget.onSaved();
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final existing = (widget.product?['images'] as List?) ?? [];
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 16, 16, MediaQuery.of(context).viewInsets.bottom + 16),
      child: SingleChildScrollView(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(widget.product == null ? 'Add New Product' : 'Edit Product', style: headline()),
          const SizedBox(height: 12),
          if (existing.isNotEmpty && images.isEmpty)
            SizedBox(
              height: 64,
              child: ListView(scrollDirection: Axis.horizontal, children: [
                for (final i in existing)
                  Padding(
                    padding: const EdgeInsets.only(right: 6),
                    child: ClipRRect(borderRadius: BorderRadius.circular(8), child: Image.network(i['image'], width: 64, height: 64, fit: BoxFit.cover, errorBuilder: (_, _, _) => const SizedBox(width: 64))),
                  ),
              ]),
            ),
          const SizedBox(height: 6),
          InkWell(
            onTap: pick,
            child: Container(
              height: images.isEmpty ? 90 : 110,
              margin: const EdgeInsets.only(bottom: 14),
              decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(10), border: Border.all(color: kOutlineVar)),
              child: images.isEmpty
                  ? Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                      const Icon(Icons.add_photo_alternate_outlined, color: kPrimary, size: 28),
                      Text(widget.product == null ? 'Add images (up to 10)' : 'Add more images (up to 10)'),
                    ])
                  : ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.all(8), children: [
                      for (final img in images)
                        Padding(padding: const EdgeInsets.only(right: 6), child: ClipRRect(borderRadius: BorderRadius.circular(8), child: Image.file(File(img.path), width: 94, fit: BoxFit.cover))),
                    ]),
            ),
          ),
          Field('Product Name *', name, error: err['name']),
          Row(children: [
            Expanded(child: Field('Price *', price, keyboard: TextInputType.number, error: err['price'])),
            const SizedBox(width: 10),
            Expanded(child: Field('Buying Price', buying, keyboard: TextInputType.number)),
          ]),
          Field('Stock', stock, keyboard: TextInputType.number, error: err['stock']),
          Field('Description', desc, maxLines: 3),
          if (widget.product != null) ...[
            const Text('Status', style: TextStyle(fontWeight: FontWeight.w600)),
            const SizedBox(height: 6),
            SegmentedButton<String>(
              segments: const [ButtonSegment(value: 'active', label: Text('Active')), ButtonSegment(value: 'inactive', label: Text('Inactive'))],
              selected: {status},
              onSelectionChanged: (s) => setState(() => status = s.first),
            ),
            const SizedBox(height: 14),
          ],
          Busy(widget.product == null ? 'Add Product' : 'Save Changes', loading: saving, onPressed: save),
        ]),
      ),
    );
  }
}

MediaType _mime(String name) => name.toLowerCase().endsWith('.png') ? MediaType('image', 'png') : MediaType('image', 'jpeg');

// ── Plans ───────────────────────────────────────────────────────────────────
// Web parity: choose billing cycle, pay via bKash, submit sender number + transaction ID.
const kBkashNumber = '01976373291';

class PlansTab extends StatefulWidget {
  const PlansTab({super.key});
  @override
  State<PlansTab> createState() => _PlansTabState();
}

class _PlansTabState extends State<PlansTab> {
  List plans = [], cycles = [];
  Map? sub, cycle;
  bool loading = true;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final r = await Api.get('/subscription/plans');
      plans = (r is Map ? r['plans'] : r) as List? ?? [];
      cycles = (await Api.get('/billing-cycle/all?activeOnly=true'))?['billingCycles'] as List? ?? [];
      cycle = cycles.cast<Map?>().firstWhere((c) => c?['_id'] == cycle?['_id'], orElse: () => cycles.isEmpty ? null : cycles.first as Map);
      sub = (await Api.get('/subscription/my'))?['subscription'] as Map?;
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    }
    if (mounted) setState(() => loading = false);
  }

  num total(Map p) => ((p['price'] ?? 0) as num) * ((cycle?['durationInMonths'] ?? 1) as num) - ((cycle?['discountAmount'] ?? 0) as num);

  void purchase(Map plan) {
    if (!online.value) return toast(context, 'Internet required to purchase a plan', error: true);
    if (cycle == null) return toast(context, 'No billing cycle available. Please try again later.', error: true);
    final mobile = TextEditingController(), trx = TextEditingController();
    Map<String, String?> err = {};
    bool busy = false;
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: kBg,
      builder: (_) => StatefulBuilder(
        builder: (ctx, set) => Padding(
          padding: EdgeInsets.fromLTRB(16, 16, 16, MediaQuery.of(ctx).viewInsets.bottom + 16),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('Upgrade to ${plan['name']}', style: headline()),
            const SizedBox(height: 4),
            Text('${cycle!['name']} · ${taka(total(plan))}', style: headline(16, kPrimary)),
            const SizedBox(height: 12),
            const AppCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('To continue, please send money to:', style: TextStyle(fontWeight: FontWeight.w600)),
                SizedBox(height: 4),
                SelectableText('• bKash: $kBkashNumber'),
                SizedBox(height: 4),
                Text('and provide the transaction details below.', style: TextStyle(color: kOutline, fontSize: 12)),
              ]),
            ),
            Field('Mobile Number *', mobile, keyboard: TextInputType.phone, hint: 'e.g. 017...', error: err['mobile']),
            Field('Transaction ID *', trx, hint: 'e.g. TRXR123456', error: err['trx']),
            Busy('Submit Payment', loading: busy, onPressed: () async {
              set(() => err = {
                    'mobile': mobile.text.trim().isEmpty ? 'Mobile number is required' : null,
                    'trx': trx.text.trim().isEmpty ? 'Transaction ID is required' : null,
                  });
              if (err.values.any((e) => e != null)) return;
              set(() => busy = true);
              try {
                await Api.post('/subscription/purchase', {
                  'planId': plan['_id'], 'billingCycleId': cycle!['_id'], 'paymentMethod': 'bkash',
                  'paymentReference': '${mobile.text.trim()} - ${trx.text.trim()}',
                });
                if (!ctx.mounted) return;
                Navigator.pop(ctx);
                toast(context, 'Upgrade requested successfully. Waiting for admin approval.');
                load();
              } catch (e) {
                if (ctx.mounted) toast(ctx, e.toString(), error: true);
                set(() => busy = false);
              }
            }),
          ]),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final active = sub?['status'] == 'active';
    final pending = sub?['status'] == 'pending';
    return loading
        ? const Center(child: CircularProgressIndicator(color: kPrimary))
        : refreshList(onRefresh: load, children: [
            AppCard(
              child: Row(children: [
                Icon(active ? Icons.verified_user : Icons.person_outline, color: active ? const Color(0xFF16A34A) : kOutline),
                const SizedBox(width: 10),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('Current Plan', style: TextStyle(color: kOutline, fontSize: 12)),
                  Text(active ? (sub!['planId']?['name'] ?? 'Active Plan') : 'Free', style: headline(16)),
                  if (active && sub!['endDate'] != null)
                    Text('Valid until ${DateFormat('dd MMM yyyy').format(DateTime.parse(sub!['endDate']).toLocal())}', style: const TextStyle(color: kOutline, fontSize: 12)),
                  if (pending) Text('${sub!['planId']?['name'] ?? 'Upgrade'} request is waiting for admin approval', style: const TextStyle(color: Color(0xFFB45309), fontSize: 12)),
                ])),
                if (active) const Pill('ACTIVE', variant: 'success'),
                if (pending) const Pill('PENDING', variant: 'warning'),
              ]),
            ),
            if (cycles.isNotEmpty) ...[
              Text('Billing Cycle', style: headline(16)),
              const SizedBox(height: 8),
              Wrap(spacing: 6, runSpacing: 6, children: [
                for (final c in cycles)
                  ChoiceChip(
                    label: Text((c['discountAmount'] ?? 0) > 0 ? '${c['name']} (৳${c['discountAmount']} off)' : '${c['name']}'),
                    selected: cycle?['_id'] == c['_id'],
                    onSelected: (_) => setState(() => cycle = c),
                  ),
              ]),
              const SizedBox(height: 12),
            ],
            Text('Available Plans', style: headline(16)),
            const SizedBox(height: 10),
            if (plans.isEmpty) const Padding(padding: EdgeInsets.all(30), child: Center(child: Text('No plans available.', style: TextStyle(color: kOutline)))),
            for (final p in plans) planCard(p, active, pending),
          ]);
  }

  Widget planCard(Map p, bool active, bool pending) {
    final free = (p['price'] ?? 0) == 0;
    final current = active ? sub?['planId']?['_id'] == p['_id'] : free;
    final original = ((p['price'] ?? 0) as num) * ((cycle?['durationInMonths'] ?? 1) as num);
    final hasDiscount = !free && (cycle?['discountAmount'] ?? 0) > 0;
    return AppCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [Expanded(child: Text(p['name'] ?? '', style: headline(18))), if (current) const Pill('Current Plan', variant: 'success')]),
        if ((p['description'] ?? '').toString().isNotEmpty) Text(p['description'], style: const TextStyle(color: kOutline)),
        const SizedBox(height: 8),
        if (free)
          Text('Free', style: headline(24, kPrimary))
        else
          Wrap(crossAxisAlignment: WrapCrossAlignment.end, children: [
            Text(taka(total(p)), style: headline(24, kPrimary)),
            Text(' /${(cycle?['name'] ?? 'mo').toString().toLowerCase()}', style: const TextStyle(color: kOutline)),
            if (hasDiscount) ...[const SizedBox(width: 8), Text(taka(original), style: const TextStyle(color: kOutline, decoration: TextDecoration.lineThrough))],
          ]),
        const SizedBox(height: 8),
        _feat('Up to ${p['maxShops'] ?? 1} Shop(s)', true),
        _feat(p['maxProductsPerShop'] == -1 ? 'Unlimited Products' : 'Up to ${p['maxProductsPerShop']} Products', true),
        _feat(p['maxInvoicesPerMonth'] == -1 ? 'Unlimited Invoices' : 'Up to ${p['maxInvoicesPerMonth']} Invoices / month', true),
        _feat('${p['maxModeratorsPerShop'] ?? 0} Moderator(s) per shop', (p['maxModeratorsPerShop'] ?? 0) > 0),
        _feat('PDF & Thermal Print Receipt', p['features']?['exportPdf'] == true),
        const SizedBox(height: 12),
        SizedBox(
          width: double.infinity,
          child: current || free
              ? OutlinedButton(onPressed: null, child: Text(current ? 'Current Plan' : 'Free'))
              : FilledButton(onPressed: pending ? null : () => purchase(p), child: Text(pending ? 'Request pending' : 'Upgrade to ${p['name']}')),
        ),
      ]),
    );
  }

  Widget _feat(String t, bool on) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 2),
        child: Row(children: [
          Icon(on ? Icons.check_circle : Icons.cancel_outlined, size: 18, color: on ? kPrimary : kOutline),
          const SizedBox(width: 8),
          Flexible(child: Text(t, style: TextStyle(color: on ? kText : kOutline))),
        ]),
      );
}

// ── Profile ─────────────────────────────────────────────────────────────────
// Web parity: personal info, member since, current plan, edit personal/shop, change password, help.
class ProfileTab extends StatefulWidget {
  const ProfileTab({super.key});
  @override
  State<ProfileTab> createState() => _ProfileTabState();
}

class _ProfileTabState extends State<ProfileTab> {
  Map? user, shop, sub;
  String name = '', email = '';
  Printer? printer;
  String paper = '58mm';

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    name = await Session.name;
    email = await Session.email;
    printer = await PrinterPrefs.printer();
    paper = await PrinterPrefs.paper();
    if (mounted) setState(() {});
    try {
      user = (await Api.get('/user/'))?['user'] as Map?;
    } catch (_) {}
    shop = await loadShop();
    try {
      sub = (await Api.get('/subscription/my'))?['subscription'] as Map?;
    } catch (_) {}
    if (mounted) setState(() {});
  }

  Future<void> pickPrinter() async {
    try {
      final list = await listPairedPrinters();
      if (!mounted) return;
      if (list.isEmpty) return toast(context, 'No paired Bluetooth printers. Pair it in Android Bluetooth settings first.', error: true);
      final p = await showModalBottomSheet<Printer>(
        context: context,
        builder: (_) => ListView(shrinkWrap: true, children: [
          const Padding(padding: EdgeInsets.all(16), child: Text('Select POS Printer', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16))),
          for (final d in list) ListTile(leading: const Icon(Icons.print_outlined), title: Text(d.name), subtitle: Text(d.address), onTap: () => Navigator.pop(context, d)),
        ]),
      );
      if (p != null) {
        await PrinterPrefs.setPrinter(p);
        setState(() => printer = p);
      }
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    }
  }

  Future<void> logout() async {
    if (!await confirm(context, 'Sign Out', 'Are you sure you want to sign out?', ok: 'Sign Out', danger: true)) return;
    try {
      await Api.post('/user/logout');
    } catch (_) {}
    await Cache.clearUser();
    await Session.clear();
    if (mounted) Navigator.pushNamedAndRemoveUntil(context, '/login', (_) => false);
  }

  /// Bottom-sheet form; [submit] throws a message to show an error, returns normally to close.
  void sheet(String title, List<Widget> fields, String button, Future<void> Function() submit) {
    if (!online.value) return toast(context, 'Internet required', error: true);
    bool busy = false;
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: kBg,
      builder: (_) => StatefulBuilder(
        builder: (ctx, set) => Padding(
          padding: EdgeInsets.fromLTRB(16, 16, 16, MediaQuery.of(ctx).viewInsets.bottom + 16),
          child: SingleChildScrollView(
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text(title, style: headline()),
              const SizedBox(height: 12),
              ...fields,
              Busy(button, loading: busy, onPressed: () async {
                set(() => busy = true);
                try {
                  await submit();
                  if (ctx.mounted) Navigator.pop(ctx);
                } catch (e) {
                  if (ctx.mounted) toast(ctx, e.toString(), error: true);
                  set(() => busy = false);
                }
              }),
            ]),
          ),
        ),
      ),
    );
  }

  void editPersonal() {
    final n = TextEditingController(text: user?['name'] ?? name);
    final ph = TextEditingController(text: user?['phone'] ?? ''), bio = TextEditingController(text: user?['bio'] ?? '');
    sheet('Personal Info', [Field('Full Name', n), Field('Phone', ph, keyboard: TextInputType.phone, hint: '01XXXXXXXXX'), Field('Bio', bio, maxLines: 3)], 'Save', () async {
      if (n.text.trim().isEmpty) throw 'Name is required';
      if (ph.text.trim().isNotEmpty && !RegExp(r'^01\d{9}$').hasMatch(ph.text.trim())) throw 'Phone must be 11 digits starting with 01';
      final r = await Api.put('/user/update-profile', {'name': n.text.trim(), 'phone': ph.text.trim(), 'bio': bio.text.trim()});
      await Session.setName(n.text.trim());
      user = r?['user'] as Map? ?? user;
      name = n.text.trim();
      if (mounted) {
        setState(() {});
        toast(context, 'Profile updated successfully!');
      }
    });
  }

  void editShop() {
    if (shop == null) return toast(context, 'No shop yet', error: true);
    final a = shop!['address'] as Map? ?? {}, s = shop!['socialLinks'] as Map? ?? {};
    final n = TextEditingController(text: shop!['name']), ph = TextEditingController(text: shop!['contactNumber'] ?? '');
    final ad = TextEditingController(text: a['address_line1'] ?? ''), city = TextEditingController(text: a['city'] ?? '');
    final fb = TextEditingController(text: s['facebook'] ?? ''), ig = TextEditingController(text: s['instagram'] ?? '');
    sheet('Shop Info', [
      Field('Shop Name', n),
      Field('Shop Phone', ph, keyboard: TextInputType.phone),
      Field('Address', ad),
      Field('City', city),
      Field('Facebook URL', fb, keyboard: TextInputType.url),
      Field('Instagram', ig, keyboard: TextInputType.url),
    ], 'Save', () async {
      if (n.text.trim().isEmpty) throw 'Shop name is required';
      final r = await Api.put('/shop/${shop!['_id']}', {
        'name': n.text.trim(),
        'contactNumber': ph.text.trim(),
        'address': {'address_line1': ad.text.trim(), 'city': city.text.trim()},
        'socialLinks': {'facebook': fb.text.trim(), 'instagram': ig.text.trim()},
      });
      shop = r?['shop'] as Map? ?? shop;
      if (mounted) {
        setState(() {});
        toast(context, 'Shop updated successfully!');
      }
    });
  }

  void changePassword() {
    final o = TextEditingController(), n = TextEditingController(), c = TextEditingController();
    sheet('Change Password', [
      Field('Current Password', o, password: true),
      Field('New Password', n, password: true, hint: 'Min. 8 characters'),
      Field('Confirm Password', c, password: true),
    ], 'Update Password', () async {
      if (o.text.isEmpty || n.text.length < 8) throw 'Enter your current password and a new one of at least 8 characters';
      if (n.text != c.text) throw "Passwords don't match";
      await Api.put('/user/update-password', {'oldPassword': o.text, 'newPassword': n.text, 'confirmPassword': c.text});
      if (mounted) toast(context, 'Password changed successfully!');
    });
  }

  void help() => showModalBottomSheet(
        context: context,
        builder: (_) => SafeArea(
          child: ListView(shrinkWrap: true, padding: const EdgeInsets.all(16), children: [
            Text('Help & Support', style: headline()),
            const SizedBox(height: 8),
            for (final (icon, t, d) in [
              (Icons.quiz_outlined, 'FAQ', 'Find answers to commonly asked questions about plans, invoices, and features.'),
              (Icons.mail_outline, 'Email Support', 'Reach us at kanto065@gmail.com for any issues or feedback.'),
              (Icons.chat_outlined, 'Live Chat', 'Chat with our support team. Available Sun–Thu, 10am–6pm BST.'),
              (Icons.bug_report_outlined, 'Report a Bug', "Found something broken? Let us know and we'll fix it ASAP."),
            ])
              ListTile(contentPadding: EdgeInsets.zero, leading: Icon(icon, color: kPrimary), title: Text(t, style: const TextStyle(fontWeight: FontWeight.w600)), subtitle: Text(d)),
          ]),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final a = shop?['address'] as Map?;
    final created = DateTime.tryParse('${user?['createdAt'] ?? ''}');
    final plan = sub?['status'] == 'active' ? (sub!['planId']?['name'] ?? 'Active') : 'Free';
    final social = shop?['socialLinks'] as Map? ?? {};
    return RefreshIndicator(
      color: kPrimary,
      onRefresh: load,
      child: ListView(physics: const AlwaysScrollableScrollPhysics(), padding: const EdgeInsets.all(16), children: [
        AppCard(
          child: Column(children: [
            CircleAvatar(radius: 32, backgroundColor: kPrimary, child: Text(name.isEmpty ? 'U' : name[0].toUpperCase(), style: headline(24, Colors.white))),
            const SizedBox(height: 8),
            Text(name.isEmpty ? 'User Name' : name, style: headline(18)),
            Text(email, style: const TextStyle(color: kOutline)),
            if ('${user?['bio'] ?? ''}'.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: Text('${user!['bio']}', textAlign: TextAlign.center)),
            const Divider(height: 24),
            _info('Phone', '${user?['phone'] ?? ''}'.isEmpty ? 'Not set' : '${user!['phone']}'),
            _info('Member since', created == null ? '—' : DateFormat('dd MMM yyyy').format(created.toLocal())),
            _info('Current plan', '$plan'),
          ]),
        ),
        AppCard(
          padding: EdgeInsets.zero,
          child: Column(children: [
            ListTile(leading: const Icon(Icons.edit_outlined, color: kPrimary), title: const Text('Edit personal info'), trailing: const Icon(Icons.chevron_right), onTap: editPersonal),
            ListTile(leading: const Icon(Icons.lock_reset, color: kPrimary), title: const Text('Change password'), trailing: const Icon(Icons.chevron_right), onTap: changePassword),
            ListTile(leading: const Icon(Icons.help_outline, color: kPrimary), title: const Text('Help & support'), trailing: const Icon(Icons.chevron_right), onTap: help),
          ]),
        ),
        Row(children: [
          Expanded(child: Text('Shop Information', style: headline(16))),
          if (shop != null) TextButton.icon(onPressed: editShop, icon: const Icon(Icons.edit, size: 16), label: const Text('Edit shop')),
        ]),
        AppCard(
          child: shop == null
              ? const Text('No shop yet', style: TextStyle(color: kOutline))
              : Column(children: [
                  _info('Shop Name', '${shop!['name'] ?? 'Not set'}'),
                  _info('Phone Number', '${shop!['contactNumber'] ?? ''}'.isEmpty ? 'Not set' : '${shop!['contactNumber']}'),
                  _info('Location', a == null ? 'No address set' : [a['address_line1'], a['city']].where((e) => e != null && '$e'.isNotEmpty).join(', ')),
                  if ('${social['facebook'] ?? ''}'.isNotEmpty) _info('Facebook', '${social['facebook']}'),
                  if ('${social['instagram'] ?? ''}'.isNotEmpty) _info('Instagram', '${social['instagram']}'),
                ]),
        ),
        Text('Connected POS Machine', style: headline(16)),
        const SizedBox(height: 8),
        AppCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (printer == null) ...[
              const Text('No POS Printer Connected', style: TextStyle(fontWeight: FontWeight.w600)),
              const Text('Pair your Bluetooth thermal printer in Android settings, then connect it here.', style: TextStyle(color: kOutline, fontSize: 12)),
              const SizedBox(height: 10),
              FilledButton(onPressed: pickPrinter, child: const Text('Connect')),
            ] else ...[
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.print, color: kPrimary),
                title: Text(printer!.name),
                subtitle: Text(printer!.address),
                trailing: IconButton(
                  icon: const Icon(Icons.link_off, color: kError),
                  onPressed: () async {
                    await PrinterPrefs.clear();
                    setState(() => printer = null);
                  },
                ),
              ),
              TextButton(onPressed: pickPrinter, child: const Text('Change printer')),
            ],
            const Divider(),
            const Text('Paper Roll Size', style: TextStyle(fontWeight: FontWeight.w600)),
            const SizedBox(height: 6),
            SegmentedButton<String>(
              segments: const [ButtonSegment(value: '58mm', label: Text('58mm')), ButtonSegment(value: '80mm', label: Text('80mm'))],
              selected: {paper},
              onSelectionChanged: (s) async {
                await PrinterPrefs.setPaper(s.first);
                setState(() => paper = s.first);
              },
            ),
          ]),
        ),
        OutlinedButton.icon(onPressed: logout, icon: const Icon(Icons.logout), label: const Text('Sign Out')),
      ]),
    );
  }

  Widget _info(String l, String v) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(children: [
          Expanded(child: Text(l, style: const TextStyle(color: kOutline))),
          Flexible(child: Text(v, textAlign: TextAlign.right, style: const TextStyle(fontWeight: FontWeight.w600))),
        ]),
      );
}

// ── Shop setup wizard ───────────────────────────────────────────────────────
class ShopSetupPage extends StatefulWidget {
  const ShopSetupPage({super.key});
  @override
  State<ShopSetupPage> createState() => _ShopSetupPageState();
}

class _ShopSetupPageState extends State<ShopSetupPage> {
  int step = 0;
  bool loading = false;
  final c = {for (final k in ['name', 'phone', 'a1', 'a2', 'city', 'state', 'zip', 'fb', 'ig']) k: TextEditingController()};
  final country = TextEditingController(text: 'Bangladesh');
  Map<String, String?> err = {};

  @override
  void initState() {
    super.initState();
    loadShop().then((s) {
      if (s != null && mounted) Navigator.pushReplacementNamed(context, '/owner');
    });
  }

  bool validate() {
    final e = <String, String?>{};
    if (step == 0) {
      if (c['name']!.text.trim().isEmpty) e['name'] = 'Shop name is required';
      final p = c['phone']!.text.trim();
      if (p.isEmpty) {
        e['phone'] = 'Contact number is required';
      } else if (!RegExp(r'^01\d{9}$').hasMatch(p)) {
        e['phone'] = 'Enter 11 digits (e.g. 01XXXXXXXXX)';
      }
    } else if (step == 1) {
      if (c['a1']!.text.trim().isEmpty) e['a1'] = 'Address line 1 is required';
      if (c['city']!.text.trim().isEmpty) e['city'] = 'City is required';
    }
    setState(() => err = e);
    return e.isEmpty;
  }

  Future<void> next() async {
    if (!validate()) return;
    if (step < 2) return setState(() => step++);
    if (!online.value) return toast(context, 'Internet required to save shop profile', error: true);
    String t(String k) => c[k]!.text.trim();
    setState(() => loading = true);
    try {
      await Api.post('/shop', {
        'name': t('name'),
        'contactNumber': t('phone'),
        'address': {'address_line1': t('a1'), 'address_line2': t('a2'), 'city': t('city'), 'state': t('state'), 'postal_code': t('zip'), 'country': country.text.trim()},
        'socialLinks': {'facebook': t('fb'), 'instagram': t('ig')},
      });
      if (!mounted) return;
      toast(context, 'Shop setup completed successfully!');
      Navigator.pushReplacementNamed(context, '/owner');
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        body: SafeArea(
          child: ListView(padding: const EdgeInsets.all(20), children: [
            Text('Setup Your Shop', style: headline(24)),
            const Text('Complete these quick 3 steps to start invoicing', style: TextStyle(color: kOutline)),
            const SizedBox(height: 16),
            Row(children: [
              for (var i = 0; i < 3; i++)
                Expanded(child: Column(children: [
                  CircleAvatar(radius: 16, backgroundColor: i <= step ? kPrimary : kOutlineVar, child: Icon(i < step ? Icons.check : [Icons.business, Icons.location_on_outlined, Icons.share][i], size: 16, color: Colors.white)),
                  const SizedBox(height: 4),
                  Text(['Identity', 'Address', 'Social'][i], style: TextStyle(fontSize: 12, color: i <= step ? kPrimary : kOutline)),
                ])),
            ]),
            const SizedBox(height: 16),
            AppCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                if (step == 0) ...[
                  Text('Shop Identity', style: headline(16)), const SizedBox(height: 12),
                  Field('Shop / Business Name', c['name']!, error: err['name'], hint: 'e.g. Dream Fashion Store'),
                  Field('Shop Contact Phone', c['phone']!, keyboard: TextInputType.phone, error: err['phone'], hint: '01XXXXXXXXX'),
                ],
                if (step == 1) ...[
                  Text('Shop Address', style: headline(16)), const SizedBox(height: 12),
                  Field('Address Line 1', c['a1']!, error: err['a1']),
                  Field('Address Line 2 (Optional)', c['a2']!),
                  Row(children: [Expanded(child: Field('City', c['city']!, error: err['city'])), const SizedBox(width: 10), Expanded(child: Field('State / Region', c['state']!))]),
                  Row(children: [Expanded(child: Field('Postal Code', c['zip']!, keyboard: TextInputType.number)), const SizedBox(width: 10), Expanded(child: Field('Country', country))]),
                ],
                if (step == 2) ...[
                  Text('Social Media (Optional)', style: headline(16)), const SizedBox(height: 12),
                  Field('Facebook Page / Link', c['fb']!, keyboard: TextInputType.url),
                  Field('Instagram Profile / Handle', c['ig']!, keyboard: TextInputType.url),
                ],
              ]),
            ),
            Row(children: [
              if (step > 0) Expanded(child: OutlinedButton(onPressed: () => setState(() => step--), child: const Text('Back'))),
              if (step > 0) const SizedBox(width: 10),
              Expanded(flex: 2, child: Busy(step == 2 ? 'Finish & Start' : 'Next Step', loading: loading, onPressed: next)),
            ]),
          ]),
        ),
      );
}
