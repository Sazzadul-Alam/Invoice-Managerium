// Admin shell: Overview, Pending, All Subs (+ Plans manager), Profile.
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'core.dart';

class AdminShell extends StatefulWidget {
  const AdminShell({super.key});
  @override
  State<AdminShell> createState() => _AdminShellState();
}

class _AdminShellState extends State<AdminShell> {
  int i = 0;
  static const _titles = ['Admin Overview', 'Pending Subscriptions', 'Subscriptions & Plans', 'Admin Profile'];
  // Bumped so Overview/Pending reload when an action in another tab changes data.
  final _key = [GlobalKey<_SubListState>(), GlobalKey<_SubListState>()];

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(_titles[i])),
        body: Column(children: [
          const OfflineBanner(),
          Expanded(
            child: IndexedStack(index: i, children: [
              const OverviewTab(),
              _SubList(key: _key[0], pendingOnly: true),
              const SubsTab(),
              const AdminProfile(),
            ]),
          ),
        ]),
        bottomNavigationBar: NavigationBar(
          selectedIndex: i,
          onDestinationSelected: (v) {
            setState(() => i = v);
            if (v == 1) _key[0].currentState?.load();
          },
          destinations: const [
            NavigationDestination(icon: Icon(Icons.bar_chart), label: 'Overview'),
            NavigationDestination(icon: Icon(Icons.schedule), label: 'Pending'),
            NavigationDestination(icon: Icon(Icons.list), label: 'All Subs'),
            NavigationDestination(icon: Icon(Icons.person_outline), label: 'Profile'),
          ],
        ),
      );
}

String _d(dynamic s) => s == null ? '-' : DateFormat('dd MMM yyyy').format(DateTime.tryParse('$s')?.toLocal() ?? DateTime.now());

Future<void> reviewAction(BuildContext c, String id, String action, VoidCallback done, {String? reason}) async {
  if (!online.value) return toast(c, 'Internet required to handle subscriptions', error: true);
  try {
    final r = await Api.put('/subscription/admin/subscriptions/$id', {'action': action, if (reason != null && reason.isNotEmpty) 'rejectionReason': reason});
    if (c.mounted) toast(c, r?['message'] ?? 'Subscription ${action}d');
    done();
  } catch (e) {
    if (c.mounted) toast(c, e.toString(), error: true);
  }
}

Future<String?> askReason(BuildContext c, String title) {
  final t = TextEditingController();
  return showDialog<String>(
    context: c,
    builder: (_) => AlertDialog(
      title: Text(title),
      content: TextField(controller: t, decoration: const InputDecoration(labelText: 'Reason (optional)'), maxLines: 2),
      actions: [
        TextButton(onPressed: () => Navigator.pop(c), child: const Text('Cancel')),
        TextButton(onPressed: () => Navigator.pop(c, t.text.trim()), child: const Text('Confirm', style: TextStyle(color: kError))),
      ],
    ),
  );
}

Widget subCard(Map s, {List<Widget> actions = const []}) => AppCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text(s['userId']?['name'] ?? 'Unknown', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16))),
          Pill(s['planId']?['name'] ?? 'Plan', variant: 'primary'),
        ]),
        Text('${s['userId']?['email'] ?? ''}${s['userId']?['phone'] != null ? ' · ${s['userId']['phone']}' : ''}', style: const TextStyle(color: kOutline, fontSize: 12)),
        if (s['shopName'] != null) Text('Shop: ${s['shopName']}', style: const TextStyle(fontSize: 12)),
        const SizedBox(height: 6),
        if (s['paymentMethod'] != null) Text('${s['paymentMethod']} · ${s['paymentReference'] ?? ''} · ${taka(s['planId']?['price'] ?? 0)}', style: const TextStyle(fontSize: 12)),
        Text('Requested ${_d(s['createdAt'])}', style: const TextStyle(color: kOutline, fontSize: 12)),
        if (actions.isNotEmpty) ...[const SizedBox(height: 8), Row(children: actions)],
      ]),
    );

// ── Overview ────────────────────────────────────────────────────────────────
class OverviewTab extends StatefulWidget {
  const OverviewTab({super.key});
  @override
  State<OverviewTab> createState() => _OverviewTabState();
}

class _OverviewTabState extends State<OverviewTab> {
  Map stats = {};
  List pending = [];
  bool loading = true;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      stats = (await Api.get('/subscription/admin/stats'))?['stats'] ?? {};
      pending = (await Api.get('/subscription/admin/subscriptions?status=pending&limit=5'))?['subscriptions'] ?? [];
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    }
    if (mounted) setState(() => loading = false);
  }

  @override
  Widget build(BuildContext context) => loading
      ? const Center(child: CircularProgressIndicator(color: kPrimary))
      : refreshList(onRefresh: load, children: [
          Row(children: [
            for (final s in [('Pending', '${stats['pending'] ?? 0}'), ('Active', '${stats['active'] ?? 0}'), ('Revenue', taka(stats['revenue'] ?? 0))])
              Expanded(child: AppCard(child: Column(children: [Text(s.$2, style: headline(20, kPrimary)), Text(s.$1, style: const TextStyle(color: kOutline, fontSize: 12))]))),
          ]),
          Text('Recent Pending', style: headline(16)),
          const SizedBox(height: 8),
          if (pending.isEmpty) const Padding(padding: EdgeInsets.all(24), child: Center(child: Text('No pending requests', style: TextStyle(color: kOutline)))),
          for (final s in pending)
            subCard(s, actions: [
              Expanded(child: OutlinedButton(
                onPressed: () async {
                  final r = await askReason(context, 'Reject Subscription');
                  if (r != null && context.mounted) reviewAction(context, s['_id'], 'reject', load, reason: r);
                },
                child: const Text('Reject'),
              )),
              const SizedBox(width: 8),
              Expanded(child: FilledButton(
                onPressed: () async {
                  if (await confirm(context, 'Approve Subscription', 'Are you sure you want to approve this subscription request?', ok: 'Approve') && context.mounted) {
                    reviewAction(context, s['_id'], 'approve', load);
                  }
                },
                child: const Text('Approve'),
              )),
            ]),
        ]);
}

// ── Pending list ────────────────────────────────────────────────────────────
class _SubList extends StatefulWidget {
  final bool pendingOnly;
  const _SubList({super.key, required this.pendingOnly});
  @override
  State<_SubList> createState() => _SubListState();
}

class _SubListState extends State<_SubList> {
  List subs = [];
  bool loading = true;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      subs = (await Api.get('/subscription/admin/subscriptions?status=pending'))?['subscriptions'] ?? [];
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    }
    if (mounted) setState(() => loading = false);
  }

  @override
  Widget build(BuildContext context) => loading
      ? const Center(child: CircularProgressIndicator(color: kPrimary))
      : refreshList(onRefresh: load, children: [
          if (subs.isEmpty) const Padding(padding: EdgeInsets.all(40), child: Center(child: Text('No pending subscriptions', style: TextStyle(color: kOutline)))),
          for (final s in subs)
            subCard(s, actions: [
              Expanded(child: OutlinedButton(
                onPressed: () async {
                  final r = await askReason(context, 'Rejection Reason');
                  if (r != null && context.mounted) reviewAction(context, s['_id'], 'reject', load, reason: r);
                },
                child: const Text('Reject'),
              )),
              const SizedBox(width: 8),
              Expanded(child: FilledButton(
                onPressed: () async {
                  if (await confirm(context, 'Approve Subscription', 'Are you sure you want to approve this subscription?', ok: 'Approve') && context.mounted) {
                    reviewAction(context, s['_id'], 'approve', load);
                  }
                },
                child: const Text('Approve'),
              )),
            ]),
        ]);
}

// ── All subs + Plans ────────────────────────────────────────────────────────
class SubsTab extends StatefulWidget {
  const SubsTab({super.key});
  @override
  State<SubsTab> createState() => _SubsTabState();
}

class _SubsTabState extends State<SubsTab> {
  String mode = 'subs'; // subs | plans | cycles
  String filter = 'all';
  List subs = [], plans = [], cycles = [];
  bool loading = true;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    setState(() => loading = true);
    try {
      if (mode == 'plans') {
        plans = (await Api.get('/subscription/admin/plans'))?['plans'] ?? [];
      } else if (mode == 'cycles') {
        cycles = (await Api.get('/billing-cycle/all'))?['billingCycles'] ?? [];
      } else {
        subs = (await Api.get('/subscription/admin/subscriptions'))?['subscriptions'] ?? [];
      }
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    }
    if (mounted) setState(() => loading = false);
  }

  Future<void> revoke(Map s) async {
    if (!online.value) return toast(context, 'Internet required', error: true);
    final r = await askReason(context, 'Revoke Access');
    if (r == null) return;
    try {
      await Api.put('/subscription/admin/subscriptions/revoke/${s['_id']}', {if (r.isNotEmpty) 'reason': r});
      setState(() => s['status'] = 'cancelled');
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    }
  }

  Future<void> togglePlan(Map p) async {
    if (!online.value) return toast(context, 'Internet required', error: true);
    try {
      await Api.put('/subscription/admin/plans/active-inactive/${p['_id']}', {'isActive': !(p['isActive'] ?? true)});
      setState(() => p['isActive'] = !(p['isActive'] ?? true));
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    }
  }

  Future<void> toggleCycle(Map c) async {
    if (!online.value) return toast(context, 'Internet required', error: true);
    try {
      await Api.put('/billing-cycle/active-inactive/${c['_id']}', {'isActive': !(c['isActive'] ?? true)});
      setState(() => c['isActive'] = !(c['isActive'] ?? true));
    } catch (e) {
      if (mounted) toast(context, e.toString(), error: true);
    }
  }

  void createCycle() {
    if (!online.value) return toast(context, 'Internet required', error: true);
    final n = TextEditingController(), m = TextEditingController(text: '1'), d = TextEditingController(text: '0');
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: kBg,
      builder: (ctx) => Padding(
        padding: EdgeInsets.fromLTRB(16, 16, 16, MediaQuery.of(ctx).viewInsets.bottom + 16),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text('Create New Cycle', style: headline()),
          const SizedBox(height: 12),
          Field('Cycle Name (e.g. Monthly, Yearly)', n),
          Row(children: [
            Expanded(child: Field('Duration (Months)', m, keyboard: TextInputType.number)), const SizedBox(width: 8),
            Expanded(child: Field('Discount Amount (৳)', d, keyboard: TextInputType.number)),
          ]),
          Busy('Create Cycle', loading: false, onPressed: () async {
            final months = int.tryParse(m.text.trim()) ?? 0;
            if (n.text.trim().isEmpty) return toast(ctx, 'Cycle name is required', error: true);
            if (months < 1) return toast(ctx, 'Duration must be at least 1 month', error: true);
            try {
              await Api.post('/billing-cycle/create', {'name': n.text.trim(), 'durationInMonths': months, 'discountAmount': double.tryParse(d.text.trim()) ?? 0});
              if (!ctx.mounted) return;
              Navigator.pop(ctx);
              toast(context, 'Billing cycle created!');
              load();
            } catch (e) {
              if (ctx.mounted) toast(ctx, e.toString(), error: true);
            }
          }),
        ]),
      ),
    );
  }

  void createPlan() {
    if (!online.value) return toast(context, 'Internet required', error: true);
    final n = TextEditingController(), pr = TextEditingController(), de = TextEditingController();
    final sh = TextEditingController(text: '1'), md = TextEditingController(text: '0'), pd = TextEditingController(text: '20'), iv = TextEditingController(text: '50');
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: kBg,
      builder: (ctx) => Padding(
        padding: EdgeInsets.fromLTRB(16, 16, 16, MediaQuery.of(ctx).viewInsets.bottom + 16),
        child: SingleChildScrollView(
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('Create New Plan', style: headline()),
            const SizedBox(height: 12),
            Field('Plan Name', n),
            Field('Price (BDT ৳)', pr, keyboard: TextInputType.number),
            Row(children: [
              Expanded(child: Field('Max Shops', sh, keyboard: TextInputType.number)), const SizedBox(width: 8),
              Expanded(child: Field('Max Moderators', md, keyboard: TextInputType.number)),
            ]),
            Row(children: [
              Expanded(child: Field('Max Products/Shop', pd, keyboard: TextInputType.number)), const SizedBox(width: 8),
              Expanded(child: Field('Max Invoices/Month', iv, keyboard: TextInputType.number)),
            ]),
            Field('Description', de),
            Busy('Create Plan', loading: false, onPressed: () async {
              if (n.text.trim().isEmpty) return toast(ctx, 'Plan name is required', error: true);
              if (double.tryParse(pr.text.trim()) == null) return toast(ctx, 'Enter a valid price', error: true);
              try {
                await Api.post('/subscription/admin/plans', {
                  'name': n.text.trim(), 'price': double.parse(pr.text.trim()),
                  if (de.text.trim().isNotEmpty) 'description': de.text.trim(),
                  'maxShops': int.tryParse(sh.text) ?? 1, 'maxModeratorsPerShop': int.tryParse(md.text) ?? 0, 'maxProductsPerShop': int.tryParse(pd.text) ?? 20, 'maxInvoicesPerMonth': int.tryParse(iv.text) ?? 50,
                });
                if (!ctx.mounted) return;
                Navigator.pop(ctx);
                toast(context, 'New plan created successfully!');
                load();
              } catch (e) {
                if (ctx.mounted) toast(ctx, e.toString(), error: true);
              }
            }),
          ]),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final list = subs.where((s) => filter == 'all' || s['status'] == filter).toList();
    return Column(children: [
      Padding(
        padding: const EdgeInsets.all(12),
        child: SegmentedButton<String>(
          segments: const [ButtonSegment(value: 'subs', label: Text('Subscriptions')), ButtonSegment(value: 'plans', label: Text('Plans')), ButtonSegment(value: 'cycles', label: Text('Cycles'))],
          selected: {mode},
          onSelectionChanged: (s) { mode = s.first; load(); },
        ),
      ),
      Expanded(
        child: loading
            ? const Center(child: CircularProgressIndicator(color: kPrimary))
            : refreshList(onRefresh: load, children: mode == 'cycles'
                ? [
                    FilledButton(onPressed: createCycle, child: const Text('+ Create New Cycle')),
                    const SizedBox(height: 12),
                    if (cycles.isEmpty) const Padding(padding: EdgeInsets.all(40), child: Center(child: Text('No billing cycles yet', style: TextStyle(color: kOutline)))),
                    for (final c in cycles)
                      AppCard(
                        child: Row(children: [
                          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(c['name'] ?? '', style: headline(16)),
                            Text('${c['durationInMonths']} month(s)${(c['discountAmount'] ?? 0) > 0 ? ' · ৳${c['discountAmount']} off' : ''}', style: const TextStyle(color: kOutline, fontSize: 12)),
                          ])),
                          Switch(value: c['isActive'] ?? true, activeThumbColor: kPrimary, onChanged: (_) => toggleCycle(c)),
                        ]),
                      ),
                  ]
                : mode == 'plans'
                ? [
                    FilledButton(onPressed: createPlan, child: const Text('+ Create New Plan')),
                    const SizedBox(height: 12),
                    for (final p in plans)
                      AppCard(
                        child: Row(children: [
                          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(p['name'] ?? '', style: headline(16)),
                            Text('${taka(p['price'] ?? 0)} · ${p['maxModeratorsPerShop'] ?? 0} mods · ${p['maxProductsPerShop']} products · ${p['maxInvoicesPerMonth']} invoices/mo', style: const TextStyle(color: kOutline, fontSize: 12)),
                          ])),
                          Switch(value: p['isActive'] ?? true, activeThumbColor: kPrimary, onChanged: (_) => togglePlan(p)),
                        ]),
                      ),
                  ]
                : [
                    SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: Row(children: [
                        for (final s in ['all', 'pending', 'active', 'expired', 'cancelled'])
                          Padding(padding: const EdgeInsets.only(right: 6), child: ChoiceChip(label: Text(s), selected: filter == s, onSelected: (_) => setState(() => filter = s))),
                      ]),
                    ),
                    const SizedBox(height: 8),
                    if (list.isEmpty) const Padding(padding: EdgeInsets.all(40), child: Center(child: Text('No subscriptions', style: TextStyle(color: kOutline)))),
                    for (final s in list)
                      AppCard(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Row(children: [
                            Expanded(child: Text(s['userId']?['name'] ?? 'Unknown', style: const TextStyle(fontWeight: FontWeight.w700))),
                            Pill('${s['status']}'.toUpperCase(), variant: {'active': 'success', 'pending': 'warning', 'expired': 'neutral', 'cancelled': 'error'}[s['status']] ?? 'neutral'),
                          ]),
                          Text('${s['userId']?['email'] ?? ''}', style: const TextStyle(color: kOutline, fontSize: 12)),
                          Text('${s['planId']?['name'] ?? ''} · ${_d(s['startDate'])} → ${_d(s['endDate'])}', style: const TextStyle(fontSize: 12)),
                          if ('${s['rejectionReason'] ?? ''}'.isNotEmpty) Text('Reason: ${s['rejectionReason']}', style: const TextStyle(color: kError, fontSize: 12)),
                          if (s['status'] == 'active') Align(alignment: Alignment.centerRight, child: TextButton(onPressed: () => revoke(s), child: const Text('Revoke Access', style: TextStyle(color: kError)))),
                        ]),
                      ),
                  ]),
      ),
    ]);
  }
}

// ── Profile ─────────────────────────────────────────────────────────────────
class AdminProfile extends StatelessWidget {
  const AdminProfile({super.key});
  @override
  Widget build(BuildContext context) => FutureBuilder<List<String>>(
        future: Future.wait([Session.name, Session.email]),
        builder: (_, snap) => ListView(padding: const EdgeInsets.all(16), children: [
          AppCard(
            child: Column(children: [
              const CircleAvatar(radius: 32, backgroundColor: kPrimary, child: Icon(Icons.admin_panel_settings, color: Colors.white, size: 32)),
              const SizedBox(height: 8),
              Text(snap.data?[0] ?? '', style: headline(18)),
              Text(snap.data?[1] ?? '', style: const TextStyle(color: kOutline)),
              const SizedBox(height: 8),
              const Pill('ADMIN', variant: 'primary'),
            ]),
          ),
          OutlinedButton.icon(
            icon: const Icon(Icons.logout),
            label: const Text('Log Out'),
            onPressed: () async {
              if (!await confirm(context, 'Logout', 'Are you sure you want to log out from Administrator console?', ok: 'Logout', danger: true)) return;
              try { await Api.post('/user/logout'); } catch (_) {}
              await Cache.clearUser();
              await Session.clear();
              if (context.mounted) Navigator.pushNamedAndRemoveUntil(context, '/login', (_) => false);
            },
          ),
        ]),
      );
}
