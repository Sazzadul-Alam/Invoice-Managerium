import { useState, useEffect, useCallback } from "react";
import { useNavigate, useParams } from "react-router";
import type { ApiUser, ApiShop, ApiPlan, ApiUserSubscription, ApiBillingCycle } from "../types";
import { authApi } from "../api/auth.api";
import { shopApi } from "../api/shop.api";
import { subscriptionApi, billingCycleApi } from "../api/subscription.api";
import { ProductManagement } from "./ProductManagement";



/* ────────────────────────────────────────────────────────────────────────── */
/*  Tabs                                                                     */
/* ────────────────────────────────────────────────────────────────────────── */

const BASE_TABS = [
  { key: "create_invoice", icon: "add_shopping_cart", label: "Create Invoice" },
  { key: "products", icon: "inventory_2", label: "Products" },
  { key: "history", icon: "history", label: "Invoice History" },
  { key: "plan", icon: "workspace_premium", label: "Buy Plan" },
  { key: "profile", icon: "manage_accounts", label: "Profile" },
];

type TabKey = string;

/* ────────────────────────────────────────────────────────────────────────── */
/*  Helpers                                                                  */
/* ────────────────────────────────────────────────────────────────────────── */

function formatAddress(addr: ApiShop["address"]): string {
  return addr?.address_line1 || "";
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr);
  return d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

function planColor(slug: string): string {
  switch (slug) {
    case "free":
      return "#70787d";
    case "starter":
      return "#005C72";
    case "business":
      return "#5d3300";
    case "enterprise":
      return "#005C72";
    default:
      return "#005C72";
  }
}

function planBg(slug: string): string {
  switch (slug) {
    case "free":
      return "var(--ds-surface-container-low)";
    case "starter":
      return "rgba(0,92,114,0.04)";
    case "business":
      return "rgba(93,51,0,0.04)";
    case "enterprise":
      return "rgba(0,92,114,0.08)";
    default:
      return "var(--ds-surface-container-low)";
  }
}

function planBorder(slug: string): string {
  switch (slug) {
    case "free":
      return "var(--ds-outline-variant)";
    case "starter":
      return "#005C72";
    case "business":
      return "var(--ds-on-tertiary-container)";
    case "enterprise":
      return "#005C72";
    default:
      return "var(--ds-outline-variant)";
  }
}

function planFeatures(plan: ApiPlan): string[] {
  const features: string[] = [];
  features.push(plan.maxShops === -1 ? "Unlimited Shops" : `${plan.maxShops} Shop${plan.maxShops > 1 ? "s" : ""}`);
  features.push(
    plan.maxProductsPerShop === -1
      ? "Unlimited Products"
      : `${plan.maxProductsPerShop} Products`
  );
  features.push(
    plan.maxInvoicesPerMonth === -1
      ? "Unlimited Invoices"
      : `${plan.maxInvoicesPerMonth} Invoices/mo`
  );
  features.push(
    plan.maxModeratorsPerShop === 0
      ? "No moderators"
      : `${plan.maxModeratorsPerShop} Moderator${plan.maxModeratorsPerShop > 1 ? "s" : ""}`
  );
  if (plan.features.receiptCustomization) features.push("Receipt Branding");
  if (plan.features.analytics) features.push("Analytics");
  return features;
}

/* ════════════════════════════════════════════════════════════════════════════ */
/*  Root Dashboard                                                            */
/* ════════════════════════════════════════════════════════════════════════════ */

import { TabCreateInvoice } from "./TabCreateInvoice";
import { TabInvoiceHistory } from "./TabInvoiceHistory";
import { InvoiceTemplate } from "../components/InvoiceTemplate";

export function Dashboard() {
  const navigate = useNavigate();
  const { tab } = useParams<{ tab?: string }>();
  const activeTab = tab || "plan";

  // ── API state ──
  const [user, setUser] = useState<ApiUser | null>(null);
  const [shop, setShop] = useState<ApiShop | null>(null);
  const [plans, setPlans] = useState<ApiPlan[]>([]);
  const [cycles, setCycles] = useState<ApiBillingCycle[]>([]);
  const [mySub, setMySub] = useState<ApiUserSubscription | null>(null);
  const [loading, setLoading] = useState(true);
  const [invoiceToEdit, setInvoiceToEdit] = useState<any>(null);

  const fetchData = useCallback(async () => {
    try {
      const [userRes, shopsRes, plansRes, subRes, cyclesRes] = await Promise.all([
        authApi.me(),
        shopApi.myShops(),
        subscriptionApi.listPlans(),
        subscriptionApi.mySubscription(),
        billingCycleApi.getAll(true),
      ]);
      setUser(userRes.user);
      // Use first owned shop as primary
      setShop(shopsRes.ownedShops[0] ?? null);
      setPlans(plansRes.plans);
      setCycles(cyclesRes.billingCycles);
      const sub = subRes.subscription;
      const isExpired = sub?.endDate && new Date(sub.endDate) < new Date();
      setMySub(isExpired ? null : sub);
    } catch (err) {
      console.error("Dashboard fetch error:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    if (!loading) {
      if (!tab) {
        navigate("/dashboard/create_invoice", { replace: true });
        return;
      }
    }
  }, [loading, tab, navigate]);

  const handleLogout = () => {
    sessionStorage.clear();
    navigate("/login");
  };

  const activeSub = mySub?.status === "active" ? mySub : null;
  const currentPlanSlug = activeSub?.planId?.slug ?? "free";
  const currentPlanName = activeSub?.planId?.name ?? "Free";

  // Days until subscription ends (only show banner when ≤ 5 days remain)
  const daysUntilExpiry = activeSub?.endDate
    ? Math.ceil((new Date(activeSub.endDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
    : null;
  const showExpiryWarning = daysUntilExpiry !== null && daysUntilExpiry <= 5 && daysUntilExpiry >= 0;

  if (loading) {
    return (
      <div
        className="min-h-screen flex items-center justify-center bg-ds-background"
        style={{ fontFamily: "'Inter', sans-serif" }}
      >
        <div className="text-center space-y-3">
          <span
            className="h-8 w-8 border-3 rounded-full animate-spin block mx-auto"
            style={{ borderColor: "var(--ds-outline-variant)", borderTopColor: "var(--ds-primary-container)" }}
          />
          <p className="text-sm text-ds-outline font-medium">Loading dashboard…</p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen flex flex-col bg-ds-background text-ds-on-background"
      style={{ fontFamily: "'Inter', sans-serif" }}
    >
      {/* ── Top App Bar ── */}
      <header
        className="sticky top-0 z-30 bg-ds-surface-container-lowest/95 backdrop-blur-md border-b border-ds-outline-variant/50 print:hidden"
      >
        <div className="flex items-center justify-between h-14 px-4 max-w-lg mx-auto w-full">
          <div className="flex items-center gap-2.5">
            <img src="/invoice_logo.png" alt="Logo" className="w-9 h-9 object-contain" />
            <span
              className="text-ds-primary font-extrabold text-base"
              style={{ fontFamily: "'Manrope', sans-serif" }}
            >
              {import.meta.env.VITE_APP_NAME || "Kanto Invoice"}
            </span>
          </div>

          <div className="flex items-center gap-1">
            {showExpiryWarning && (
              <button
                onClick={() => navigate("/dashboard/plan")}
                className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 transition-colors animate-pulse"
                title={
                  daysUntilExpiry === 0
                    ? "Your subscription ends today — tap to renew"
                    : daysUntilExpiry === 1
                      ? "Your subscription ends tomorrow — tap to renew"
                      : `Your subscription ends in ${daysUntilExpiry} days — tap to renew`
                }
              >
                {daysUntilExpiry === 0 ? "Ends today" : `${daysUntilExpiry}d left`}
              </button>
            )}
            {/* Plan badge */}
            <span
              className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border"
              style={{
                color: planColor(currentPlanSlug),
                borderColor: planBorder(currentPlanSlug),
                background: planBg(currentPlanSlug),
              }}
            >
              {currentPlanName}
            </span>
            {/* Android app download (APK uploaded by CI on every passing build on main) */}
            <a
              href="/download/memobook.apk"
              download="MemoBook.apk"
              className="ml-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border border-ds-primary text-ds-primary hover:bg-ds-primary hover:text-white transition-colors"
              title="Download the Memo Book Android app"
            >
              <span className="material-symbols-outlined text-[14px] leading-none">download</span>
              App
            </a>
            <button
              onClick={handleLogout}
              className="ml-1 p-2 rounded-full text-ds-outline hover:bg-ds-surface-container-high transition-colors"
              title="Logout"
            >
              <span className="material-symbols-outlined text-xl">logout</span>
            </button>
          </div>
        </div>
      </header>

      {/* ── Page Content ── */}
      <main className="flex-1 overflow-y-auto pb-24 max-w-lg mx-auto w-full">
        {activeTab === "plan" && (
          <TabBuyPlan
            user={user}
            plans={plans}
            cycles={cycles}
            mySub={mySub}
            currentPlanSlug={currentPlanSlug}
            onRefresh={fetchData}
          />
        )}
        {activeTab === "products" && <ProductManagement mySub={mySub} shop={shop} />}
        {activeTab === "create_invoice" && (
          <TabCreateInvoice
            shop={shop}
            editInvoice={invoiceToEdit}
            onCancelEdit={() => {
              setInvoiceToEdit(null);
              navigate("/dashboard/history");
            }}
          />
        )}
        {activeTab === "history" && (
          <TabInvoiceHistory
            shop={shop}
            onEditInvoice={(inv) => {
              setInvoiceToEdit(inv);
              navigate("/dashboard/create_invoice");
            }}
          />
        )}
        {activeTab === "profile" && (
          <TabProfile
            user={user}
            shop={shop}
            mySub={mySub}
            currentPlanName={currentPlanName}
            onLogout={handleLogout}
            onUserUpdated={(u) => setUser(u)}
            onShopUpdated={(s) => setShop(s)}
            onGoToBuyPlan={() => navigate("/dashboard/plan")}
          />
        )}
      </main>

      {/* ── Bottom Nav ── */}
      <nav
        className="fixed bottom-0 left-0 right-0 z-40 border-t print:hidden"
        style={{
          background: "rgba(248,250,251,0.97)",
          borderColor: "var(--ds-outline-variant)",
          backdropFilter: "blur(16px)",
        }}
      >
        <div className="max-w-lg mx-auto flex items-stretch h-16">
          {BASE_TABS.map((tabItem) => {
            const active = tabItem.key === activeTab;
            return (
              <button
                key={tabItem.key}
                onClick={() => navigate(`/dashboard/${tabItem.key}`)}
                className="flex-1 flex flex-col items-center justify-center gap-0.5 transition-all active:scale-95"
              >
                <span
                  className="material-symbols-outlined text-[22px] transition-all"
                  style={{
                    fontVariationSettings: active ? "'FILL' 1" : "'FILL' 0",
                    color: active
                      ? "var(--ds-primary-container)"
                      : "var(--ds-outline)",
                  }}
                >
                  {tabItem.icon}
                </span>
                <span
                  className="text-[10px] font-semibold tracking-wide transition-colors"
                  style={{
                    color: active
                      ? "var(--ds-primary-container)"
                      : "var(--ds-outline)",
                  }}
                >
                  {tabItem.label}
                </span>
                {active && (
                  <div
                    className="absolute bottom-0 h-0.5 w-10 rounded-full"
                    style={{ background: "var(--ds-primary-container)" }}
                  />
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════════════ */
/*  Tab 1 — Buy Plan                                                          */
/* ════════════════════════════════════════════════════════════════════════════ */

function TabBuyPlan({
  user,
  plans,
  cycles,
  mySub,
  currentPlanSlug,
  onRefresh,
}: {
  user: ApiUser | null;
  plans: ApiPlan[];
  cycles: ApiBillingCycle[];
  mySub: ApiUserSubscription | null;
  currentPlanSlug: string;
  onRefresh: () => void;
}) {
  const userName = user?.name ?? sessionStorage.getItem("userName") ?? "Shop Owner";
  const subStatus = mySub?.status;

  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [selectedCycleId, setSelectedCycleId] = useState<string>("");
  const [mobileNumber, setMobileNumber] = useState("");
  const [transactionId, setTransactionId] = useState("");
  const [loadingPurchase, setLoadingPurchase] = useState(false);
  const [toast, setToast] = useState("");

  useEffect(() => {
    if (cycles.length > 0 && !selectedCycleId) {
      setSelectedCycleId(cycles[0]._id);
    }
  }, [cycles, selectedCycleId]);

  const activeCycle = cycles.find(c => c._id === selectedCycleId);

  const handlePurchase = async (plan: ApiPlan) => {
    if (!mobileNumber || !transactionId || !selectedCycleId) {
      setToast("Mobile number, Transaction ID, and Billing Cycle are required.");
      setTimeout(() => setToast(""), 3000);
      return;
    }
    setLoadingPurchase(true);
    try {
      await subscriptionApi.purchase({
        planId: plan._id,
        billingCycleId: selectedCycleId,
        paymentMethod: "bkash",
        paymentReference: `${mobileNumber} - ${transactionId}`,
      });
      setToast("Upgrade requested successfully. Waiting for admin approval.");
      setTimeout(() => setToast(""), 3000);
      setSelectedPlanId(null);
      setMobileNumber("");
      setTransactionId("");
      onRefresh();
    } catch (err: any) {
      setToast(err.message || "Failed to purchase plan.");
      setTimeout(() => setToast(""), 3000);
    } finally {
      setLoadingPurchase(false);
    }
  };

  return (
    <div className="px-4 pt-5 pb-4 space-y-4">
      {/* Welcome banner */}
      <div
        className="rounded-2xl p-5 relative overflow-hidden"
        style={{ background: "var(--ds-primary-container)" }}
      >
        <div className="relative z-10">
          <p className="text-white/70 text-xs font-semibold uppercase tracking-widest mb-1">
            Welcome back
          </p>
          <h2
            className="text-white text-xl font-extrabold mb-0.5"
            style={{ fontFamily: "'Manrope', sans-serif" }}
          >
            {userName}
          </h2>
          <p className="text-white/60 text-xs">
            You're on the <strong className="text-white">{mySub?.planId?.name ?? "Free"}</strong> plan.
            {subStatus === "pending" && (
              <span className="ml-1 text-yellow-200">⏳ Upgrade pending approval</span>
            )}
            {subStatus !== "pending" && " Upgrade anytime to unlock more."}
          </p>
        </div>
        <div
          className="absolute -top-6 -right-6 w-28 h-28 rounded-full opacity-10"
          style={{ background: "white" }}
        />
        <div
          className="absolute bottom-0 right-4 w-16 h-16 rounded-full opacity-10"
          style={{ background: "white" }}
        />
      </div>

      <h3
        className="text-sm font-bold text-ds-on-surface uppercase tracking-widest pt-1"
        style={{ fontFamily: "'Manrope', sans-serif" }}
      >
        Subscription Plans
      </h3>

      {plans.length === 0 && (
        <p className="text-sm text-ds-outline text-center py-8">No plans available.</p>
      )}

      {/* Billing cycle selector */}
      {plans.length > 0 && cycles.length > 0 && (
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-ds-outline mb-2">
            Billing Cycle
          </p>
          <div className="flex flex-wrap gap-2">
            {cycles.map((cycle) => {
              const active = selectedCycleId === cycle._id;
              return (
                <button
                  key={cycle._id}
                  onClick={() => setSelectedCycleId(cycle._id)}
                  className={`px-4 py-2 rounded-full border text-xs font-bold transition-all active:scale-95 ${
                    active
                      ? "text-white border-transparent"
                      : "text-ds-on-surface-variant bg-ds-surface-container-lowest border-ds-outline-variant"
                  }`}
                  style={active ? { background: "var(--ds-primary)" } : undefined}
                >
                  {cycle.name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {plans
        .filter((p) => p.isActive)
        .map((plan) => {
          const isCurrent = plan.slug === currentPlanSlug;
          const color = planColor(plan.slug);
          const bg = planBg(plan.slug);
          const border = planBorder(plan.slug);
          const features = planFeatures(plan);

          return (
            <div
              key={plan._id}
              className="rounded-2xl border p-5 transition-all"
              style={{
                background: bg,
                borderColor: border,
                borderWidth: isCurrent ? 1 : plan.slug === "starter" ? 2 : 1,
              }}
            >
              <div className="flex items-start justify-between mb-3">
                <div>
                  <span
                    className="text-lg font-extrabold"
                    style={{ color, fontFamily: "'Manrope', sans-serif" }}
                  >
                    {plan.name}
                  </span>
                  {isCurrent && (
                    <span
                      className="ml-2 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full"
                      style={{
                        background: "var(--ds-surface-container-high)",
                        color: "var(--ds-outline)",
                      }}
                    >
                      Active
                    </span>
                  )}
                </div>
                <div className="text-right">
                  {plan.price === 0 ? (
                    <span className="text-xl font-bold" style={{ color }}>
                      Free
                    </span>
                  ) : (() => {
                    const months = activeCycle?.durationInMonths ?? 1;
                    const discount = activeCycle?.discountAmount ?? 0;
                    const original = plan.price * months;
                    const final = Math.max(0, original - discount);
                    const hasDiscount = discount > 0 && activeCycle;
                    return (
                      <div className="flex flex-col items-end leading-tight">
                        {hasDiscount && (
                          <span className="text-xs text-ds-outline line-through font-semibold">
                            ৳{original}
                          </span>
                        )}
                        <div>
                          <span className="text-xl font-extrabold" style={{ color }}>
                            ৳{final}
                          </span>
                          <span className="text-xs text-ds-outline ml-0.5">
                            /{activeCycle ? activeCycle.name.toLowerCase() : "mo"}
                          </span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>

              {plan.description && (
                <p className="text-xs text-ds-on-surface-variant mb-3">{plan.description}</p>
              )}

              <ul className="space-y-1.5 mb-4">
                {features.map((f) => (
                  <li key={f} className="flex items-center gap-2 text-xs text-ds-on-surface-variant">
                    <span
                      className="material-symbols-outlined text-sm"
                      style={{ fontVariationSettings: "'FILL' 1", color }}
                    >
                      check_circle
                    </span>
                    {f}
                  </li>
                ))}
              </ul>

              {!isCurrent && selectedPlanId !== plan._id && (
                <button
                  onClick={() => plan.slug !== "enterprise" && setSelectedPlanId(plan._id)}
                  className="w-full py-2.5 rounded-xl text-sm font-bold transition-all active:scale-[0.98] text-white"
                  style={{ background: color }}
                >
                  {plan.slug === "enterprise" ? "Contact Us" : "Upgrade"} →
                </button>
              )}

              {!isCurrent && selectedPlanId === plan._id && (
                <div className="mt-4 p-4 rounded-xl border" style={{ borderColor: color, background: "var(--ds-surface-container-lowest)" }}>
                  <p className="text-xs text-ds-on-surface-variant mb-3 font-semibold leading-relaxed">
                    {plan.description}
                  </p>
                  <div className="p-3 mb-4 rounded-lg text-xs" style={{ background: "rgba(232,167,53,0.1)", border: "1px solid rgba(232,167,53,0.3)" }}>
                    <p className="font-semibold text-ds-on-surface mb-1">To continue, please send money to:</p>
                    <p className="text-ds-on-surface-variant font-medium">• bKash: 01976373291</p>
                    <p className="text-ds-on-surface-variant font-medium mt-1">and provide the transaction details below.</p>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-ds-outline mb-1">Mobile Number</label>
                      <input
                        type="text"
                        placeholder="e.g. 017..."
                        value={mobileNumber}
                        onChange={(e) => setMobileNumber(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border text-sm focus:outline-none"
                        style={{ borderColor: "var(--ds-outline-variant)", background: "var(--ds-surface-container-highest)" }}
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-ds-outline mb-1">Transaction ID</label>
                      <input
                        type="text"
                        placeholder="e.g. TRXR123456"
                        value={transactionId}
                        onChange={(e) => setTransactionId(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border text-sm focus:outline-none"
                        style={{ borderColor: "var(--ds-outline-variant)", background: "var(--ds-surface-container-highest)" }}
                      />
                    </div>
                    <div className="flex gap-2 mt-4">
                      <button
                        onClick={() => setSelectedPlanId(null)}
                        className="flex-1 py-2 rounded-lg text-xs font-bold transition-all border"
                        style={{ borderColor: "var(--ds-outline)", color: "var(--ds-outline)" }}
                        disabled={loadingPurchase}
                      >
                        Cancel
                      </button>
                      <button
                        onClick={() => handlePurchase(plan)}
                        className="flex-[2] py-2 rounded-lg text-xs font-bold transition-all text-white flex items-center justify-center gap-2"
                        style={{ background: color, opacity: loadingPurchase ? 0.7 : 1 }}
                        disabled={loadingPurchase}
                      >
                        {loadingPurchase ? "Submitting..." : "Submit Payment"}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {isCurrent && (
                <div
                  className="text-center text-xs font-semibold py-2 rounded-xl"
                  style={{
                    color: "var(--ds-outline)",
                    background: "var(--ds-surface-container)",
                  }}
                >
                  Current plan
                </div>
              )}
            </div>
          );
        })}

      {toast && (
        <div
          className="fixed bottom-24 left-1/2 -translate-x-1/2 px-4 py-2 rounded-xl text-sm font-semibold shadow-lg z-[200] transition-all"
          style={{ background: "var(--ds-on-surface)", color: "var(--ds-surface-container-lowest)" }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}




/* ════════════════════════════════════════════════════════════════════════════ */
/*  Tab 4 — Profile (Fully Dynamic)                                           */
/* ════════════════════════════════════════════════════════════════════════════ */

function TabProfile({
  user,
  shop,
  mySub,
  currentPlanName,
  onLogout,
  onUserUpdated,
  onShopUpdated,
  onGoToBuyPlan,
}: {
  user: ApiUser | null;
  shop: ApiShop | null;
  mySub: ApiUserSubscription | null;
  currentPlanName: string;
  onLogout: () => void;
  onUserUpdated: (u: ApiUser) => void;
  onShopUpdated: (s: ApiShop) => void;
  onGoToBuyPlan?: () => void;
}) {
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [editShopOpen, setEditShopOpen] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);

  const showToast = (msg: string, type: "success" | "error" = "success") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3000);
  };

  const handleResendVerification = async () => {
    setVerifyLoading(true);
    try {
      // The send-verify-mail endpoint is commented out in routes,
      // so we just show a message for now
      showToast("Verification email feature coming soon.", "success");
    } catch {
      showToast("Failed to send verification email.", "error");
    } finally {
      setVerifyLoading(false);
    }
  };

  const memberSince = user?.createdAt ? formatDate(user.createdAt) : "—";
  const subExpiry = mySub?.endDate
    ? new Date(mySub.endDate).toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    })
    : "—";

  const isActive = mySub?.status === "active";

  const InfoRow = ({ icon, label, value, sub }: { icon: string; label: string; value: string; sub?: string }) => (
    <div className="flex items-center gap-3 px-4 py-3">
      <span
        className="material-symbols-outlined text-[20px] flex-shrink-0"
        style={{ color: "var(--ds-primary-container)", fontVariationSettings: "'FILL' 1" }}
      >
        {icon}
      </span>
      <div className="flex-1 min-w-0">
        <p className="text-[10px] text-ds-outline font-semibold uppercase tracking-wider">{label}</p>
        <p className="text-sm font-semibold text-ds-on-surface mt-0.5 truncate">{value}</p>
        {sub && <p className="text-[10px] text-ds-outline mt-0.5">{sub}</p>}
      </div>
    </div>
  );

  const ActionRow = ({
    icon,
    label,
    onClick,
    accent,
    danger,
  }: {
    icon: string;
    label: string;
    onClick: () => void;
    accent?: boolean;
    danger?: boolean;
  }) => (
    <button
      onClick={onClick}
      className="w-full flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-ds-surface-container-low active:bg-ds-surface-container"
    >
      <span
        className="material-symbols-outlined text-[20px] flex-shrink-0"
        style={{
          color: danger
            ? "var(--ds-error)"
            : accent
              ? "#b8860b"
              : "var(--ds-on-surface-variant)",
        }}
      >
        {icon}
      </span>
      <span
        className="text-sm font-semibold flex-1 text-left"
        style={{
          color: danger
            ? "var(--ds-error)"
            : accent
              ? "#8a6a00"
              : "var(--ds-on-surface)",
        }}
      >
        {label}
      </span>
      <span className="material-symbols-outlined text-base text-ds-outline-variant">chevron_right</span>
    </button>
  );

  const sectionCardStyle = {
    background: "var(--ds-surface-container-lowest)",
    borderColor: "var(--ds-outline-variant)",
  };

  const shopAddress = [
    shop?.address?.address_line1,
    shop?.address?.city,
  ].filter(Boolean).join(", ");

  return (
    <div className="pt-5 pb-4 relative space-y-4" style={{ background: "var(--ds-background)" }}>
      {/* Toast notification */}
      {toast && (
        <div
          className="fixed top-16 left-1/2 -translate-x-1/2 z-[200] px-5 py-3 rounded-xl shadow-lg flex items-center gap-2 text-sm font-medium max-w-sm animate-in"
          style={{
            background: toast.type === "success" ? "var(--ds-secondary-container)" : "var(--ds-error-container)",
            color: toast.type === "success" ? "var(--ds-on-secondary-container)" : "var(--ds-on-error-container)",
          }}
        >
          <span className="material-symbols-outlined text-base">
            {toast.type === "success" ? "check_circle" : "error"}
          </span>
          {toast.msg}
        </div>
      )}

      {/* ── Identity ── */}
      <div className="mx-4 rounded-2xl border overflow-hidden relative" style={sectionCardStyle}>
        <button
          onClick={() => setEditProfileOpen(true)}
          className="absolute top-3 right-3 p-2 rounded-full hover:bg-ds-surface-container-high transition-colors z-10"
          title="Edit personal info"
          aria-label="Edit personal info"
        >
          <span className="material-symbols-outlined text-[18px] text-ds-primary-container">edit</span>
        </button>
        <div className="p-5 flex items-center gap-4">
          <div
            className="h-16 w-16 rounded-2xl flex items-center justify-center text-2xl font-extrabold text-white flex-shrink-0 overflow-hidden"
            style={{ background: "var(--ds-primary-container)" }}
          >
            {user?.image ? (
              <img
                src={user.image.startsWith("http") ? user.image : `https://api.memobook.shop/uploads/image/${user.image}`}
                alt="Avatar"
                className="h-full w-full object-cover"
              />
            ) : (
              (user?.name ?? "U").charAt(0).toUpperCase()
            )}
          </div>
          <div className="flex-1 min-w-0 pr-8">
            <p
              className="text-ds-on-surface font-extrabold text-base truncate"
              style={{ fontFamily: "'Manrope', sans-serif" }}
            >
              {user?.name ?? "—"}
            </p>
            <p className="text-ds-outline text-xs truncate mt-0.5">{user?.email ?? "No email"}</p>
            <p className="text-ds-outline text-xs truncate mt-0.5">{user?.phone || "No phone"}</p>
            <div className="flex items-center gap-1.5 mt-2 flex-wrap">
              <span
                className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full"
                style={{ background: "rgba(0,92,114,0.08)", color: "var(--ds-primary-container)" }}
              >
                Shop Owner
              </span>
              {user?.isVerified && (
                <span
                  className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full flex items-center gap-0.5"
                  style={{ background: "rgba(0,128,0,0.08)", color: "#2e7d32" }}
                >
                  <span
                    className="material-symbols-outlined text-[10px]"
                    style={{ fontVariationSettings: "'FILL' 1" }}
                  >
                    verified
                  </span>
                  Verified
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ── Change Password ── */}
      <div className="mx-4 rounded-2xl border overflow-hidden" style={sectionCardStyle}>
        <ActionRow icon="lock" label="Change password" onClick={() => setChangePasswordOpen(true)} />
      </div>

      {/* ── Subscription ── */}
      <div className="mx-4 rounded-2xl border divide-y divide-ds-outline-variant overflow-hidden" style={sectionCardStyle}>
        <InfoRow icon="calendar_today" label="Member since" value={memberSince} />
        <InfoRow
          icon="workspace_premium"
          label="Current plan"
          value={`${currentPlanName} Plan`}
          sub={mySub?.endDate ? `Expires ${subExpiry}` : undefined}
        />
        <button
          onClick={() => onGoToBuyPlan?.()}
          className="w-full flex items-center gap-3 px-4 py-3.5 transition-all active:scale-[0.98] hover:brightness-105"
          style={{
            background: "linear-gradient(135deg, #f6c34a 0%, #e8a735 60%, #c8841a 100%)",
            boxShadow: "inset 0 -1px 0 rgba(0,0,0,0.08)",
          }}
        >
          <span className="material-symbols-outlined text-[20px] text-white flex-shrink-0 drop-shadow-sm">
            auto_awesome
          </span>
          <span className="text-sm font-extrabold flex-1 text-left text-white tracking-wide drop-shadow-sm">
            {isActive ? "Upgrade Plan" : "Get Premium"}
          </span>
          <span className="material-symbols-outlined text-base text-white/90">chevron_right</span>
        </button>
      </div>

      {/* ── Shop ── */}
      <div className="mx-4 rounded-2xl border overflow-hidden" style={sectionCardStyle}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-ds-outline-variant">
          <div className="flex items-center gap-2">
            <span
              className="material-symbols-outlined text-[20px]"
              style={{ color: "var(--ds-primary-container)", fontVariationSettings: "'FILL' 1" }}
            >
              storefront
            </span>
            <p className="text-sm font-bold text-ds-on-surface" style={{ fontFamily: "'Manrope', sans-serif" }}>
              Shop
            </p>
          </div>
          {shop && (
            <button
              onClick={() => setEditShopOpen(true)}
              className="p-2 -mr-1 rounded-full hover:bg-ds-surface-container-high transition-colors"
              title="Edit shop"
              aria-label="Edit shop"
            >
              <span className="material-symbols-outlined text-[18px] text-ds-primary-container">edit</span>
            </button>
          )}
        </div>
        {shop ? (
          <div className="px-4 py-4 space-y-3">
            <p
              className="text-base font-extrabold text-ds-on-surface tracking-tight"
              style={{ fontFamily: "'Manrope', sans-serif" }}
            >
              {shop.name}
            </p>
            <div className="grid grid-cols-[20px_1fr] gap-x-2.5 gap-y-2.5 text-[13px] text-ds-on-surface-variant items-start">
              <span className="material-symbols-outlined text-[18px] text-ds-primary-container leading-[20px]">call</span>
              <span className="font-semibold leading-[20px] tabular-nums tracking-wide">
                {shop.contactNumber || <span className="text-ds-outline font-normal italic">Not set</span>}
              </span>
              <span className="material-symbols-outlined text-[18px] text-ds-primary-container leading-[20px]">location_on</span>
              <span className="font-medium leading-[20px]">
                {shopAddress || <span className="text-ds-outline font-normal italic">No address set</span>}
              </span>
            </div>
          </div>
        ) : (
          <div className="px-4 py-5 text-sm text-ds-outline text-center">No shop yet</div>
        )}
      </div>

      {/* ── Support ── */}
      <div className="mx-4 rounded-2xl border overflow-hidden" style={sectionCardStyle}>
        <ActionRow icon="help" label="Help & support" onClick={() => setHelpOpen(true)} />
      </div>

      {/* ── Sign out ── */}
      <div className="mx-4 mt-6">
        <button
          onClick={onLogout}
          className="w-full py-3.5 rounded-xl text-sm font-bold flex items-center justify-center gap-2 border transition-all active:scale-[0.98]"
          style={{
            color: "var(--ds-error)",
            borderColor: "var(--ds-error)",
            background: "rgba(186,26,26,0.04)",
          }}
        >
          <span className="material-symbols-outlined text-xl">logout</span>
          Sign out
        </button>
      </div>

      {/* ── Modals ── */}
      {editProfileOpen && user && (
        <EditProfileModal
          user={user}
          shop={shop}
          mode="personal"
          onClose={() => setEditProfileOpen(false)}
          onSaved={(u) => {
            onUserUpdated(u);
            showToast("Profile updated!");
            setEditProfileOpen(false);
          }}
          onError={(msg) => showToast(msg, "error")}
        />
      )}

      {editShopOpen && user && shop && (
        <EditProfileModal
          user={user}
          shop={shop}
          mode="shop"
          onClose={() => setEditShopOpen(false)}
          onSaved={(_u, s) => {
            if (s) onShopUpdated(s);
            showToast("Shop updated!");
            setEditShopOpen(false);
          }}
          onError={(msg) => showToast(msg, "error")}
        />
      )}

      {changePasswordOpen && (
        <ChangePasswordModal
          onClose={() => setChangePasswordOpen(false)}
          onSaved={() => {
            showToast("Password changed!");
            setChangePasswordOpen(false);
          }}
          onError={(msg) => showToast(msg, "error")}
        />
      )}

      {helpOpen && (
        <HelpModal onClose={() => setHelpOpen(false)} />
      )}
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────────────── */
/*  Edit Profile Modal                                                         */
/* ──────────────────────────────────────────────────────────────────────────── */

function EditProfileModal({
  user,
  shop,
  mode = "all",
  onClose,
  onSaved,
  onError,
}: {
  user: ApiUser;
  shop: ApiShop | null;
  mode?: "all" | "shop" | "personal";
  onClose: () => void;
  onSaved: (user: ApiUser, shop: ApiShop | null) => void;
  onError: (msg: string) => void;
}) {
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(user.phone || "");
  const [bio, setBio] = useState(user.bio || "");
  const [shopName, setShopName] = useState(shop?.name || "");
  const [shopContact, setShopContact] = useState(shop?.contactNumber || "");
  const [shopAddr, setShopAddr] = useState(shop?.address?.address_line1 || "");
  const [shopCity, setShopCity] = useState(shop?.address?.city || "");
  const [shopFb, setShopFb] = useState(shop?.socialLinks?.facebook || "");
  const [shopIg, setShopIg] = useState(shop?.socialLinks?.instagram || "");
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      // Update user profile (only when editing personal info)
      let userOut: ApiUser = user;
      if (mode === "all" || mode === "personal") {
        const userRes = await authApi.updateProfile({ name, phone, bio });
        sessionStorage.setItem("userName", name);
        userOut = userRes.user;
      }

      // Update shop only when editing shop info
      let updatedShop: ApiShop | null = null;
      if (shop && mode !== "personal") {
        const shopRes = await shopApi.updateShop(shop._id, {
          name: shopName,
          contactNumber: shopContact,
          address: {
            address_line1: shopAddr,
            city: shopCity,
          },
          socialLinks: {
            facebook: shopFb,
            instagram: shopIg,
          },
        });
        updatedShop = shopRes.shop;
      }

      onSaved(userOut, updatedShop);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to update profile");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" onClick={onClose}>
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
      {/* Sheet */}
      <div
        className="relative w-full max-w-lg bg-ds-surface-container-lowest rounded-t-3xl shadow-2xl max-h-[85vh] overflow-y-auto animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag handle */}
        <div className="flex justify-center pt-3 pb-2">
          <div className="w-10 h-1 rounded-full bg-ds-outline-variant" />
        </div>

        <div className="px-5 pb-8 space-y-5">
          <div className="flex items-center justify-between">
            <h3
              className="text-lg font-extrabold text-ds-primary"
              style={{ fontFamily: "'Manrope', sans-serif" }}
            >
              {mode === "shop" ? "Edit Shop" : mode === "personal" ? "Edit Personal Info" : "Edit Profile"}
            </h3>
            <button
              onClick={onClose}
              className="p-2 rounded-full hover:bg-ds-surface-container-high transition-colors"
            >
              <span className="material-symbols-outlined text-xl text-ds-outline">close</span>
            </button>
          </div>

          {/* User fields */}
          {mode !== "shop" && (
            <>
              {mode === "all" && <p className="text-[10px] font-bold uppercase tracking-wider text-ds-outline">Personal Info</p>}
              <InputField icon="person" label="Full Name" value={name} onChange={setName} />
              <InputField icon="call" label="Phone" value={phone} onChange={setPhone} type="tel" />
              <InputField icon="info" label="Bio" value={bio} onChange={setBio} multiline />
            </>
          )}

          {/* Shop fields */}
          {shop && mode !== "personal" && (
            <>
              {mode === "all" && <p className="text-[10px] font-bold uppercase tracking-wider text-ds-outline pt-2">Shop Info</p>}
              <InputField icon="storefront" label="Shop Name" value={shopName} onChange={setShopName} />
              <InputField icon="call" label="Shop Phone" value={shopContact} onChange={setShopContact} type="tel" />
              <InputField icon="location_on" label="Address" value={shopAddr} onChange={setShopAddr} />
              <InputField icon="location_city" label="City" value={shopCity} onChange={setShopCity} />
              <InputField icon="public" label="Facebook URL" value={shopFb} onChange={setShopFb} />
              <InputField icon="photo_camera" label="Instagram" value={shopIg} onChange={setShopIg} />
            </>
          )}

          {/* Save button */}
          <button
            onClick={handleSave}
            disabled={saving}
            className="w-full py-3.5 rounded-xl text-sm font-bold text-white flex items-center justify-center gap-2 active:scale-[0.98] transition-all disabled:opacity-50"
            style={{ background: "var(--ds-primary-container)" }}
          >
            {saving ? (
              <>
                <span className="h-4 w-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                Saving…
              </>
            ) : (
              <>
                <span className="material-symbols-outlined text-lg">save</span>
                Save Changes
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────────────── */
/*  Change Password Modal                                                      */
/* ──────────────────────────────────────────────────────────────────────────── */

function ChangePasswordModal({
  onClose,
  onSaved,
  onError,
}: {
  onClose: () => void;
  onSaved: () => void;
  onError: (msg: string) => void;
}) {
  const [oldPass, setOldPass] = useState("");
  const [newPass, setNewPass] = useState("");
  const [confirmPass, setConfirmPass] = useState("");
  const [saving, setSaving] = useState(false);
  const [showOld, setShowOld] = useState(false);
  const [showNew, setShowNew] = useState(false);

  // Password strength
  const passwordStrength = (() => {
    const p = newPass;
    if (!p) return 0;
    let s = 0;
    if (p.length >= 8) s++;
    if (p.length >= 10) s++;
    if (/[A-Z]/.test(p)) s++;
    if (/[0-9!@#$%]/.test(p)) s++;
    return s;
  })();
  const strengthLabel = ["", "Weak", "Fair", "Good", "Strong"][passwordStrength];
  const strengthColor = [
    "",
    "bg-red-500",
    "bg-amber-500",
    "bg-yellow-400",
    "bg-emerald-500",
  ][passwordStrength];
  const strengthTextColor = [
    "",
    "text-red-600",
    "text-amber-600",
    "text-yellow-600",
    "text-emerald-600",
  ][passwordStrength];

  const handleSave = async () => {
    if (!oldPass || !newPass || !confirmPass) {
      onError("All fields are required");
      return;
    }
    if (newPass !== confirmPass) {
      onError("New passwords don't match");
      return;
    }
    if (newPass.length < 6) {
      onError("Password must be at least 6 characters");
      return;
    }
    setSaving(true);
    try {
      await authApi.updatePassword({
        oldPassword: oldPass,
        newPassword: newPass,
        confirmPassword: confirmPass,
      });
      onSaved();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to change password");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
      <div
        className="relative w-full max-w-lg bg-ds-surface-container-lowest rounded-t-3xl shadow-2xl max-h-[85vh] overflow-y-auto animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-center pt-3 pb-2">
          <div className="w-10 h-1 rounded-full bg-ds-outline-variant" />
        </div>

        <div className="px-5 pb-8 space-y-5">
          <div className="flex items-center justify-between">
            <h3
              className="text-lg font-extrabold text-ds-primary"
              style={{ fontFamily: "'Manrope', sans-serif" }}
            >
              Change Password
            </h3>
            <button
              onClick={onClose}
              className="p-2 rounded-full hover:bg-ds-surface-container-high transition-colors"
            >
              <span className="material-symbols-outlined text-xl text-ds-outline">close</span>
            </button>
          </div>

          {/* Old Password */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-ds-on-surface-variant ml-1">Current Password</label>
            <div className="relative">
              <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-ds-outline text-xl pointer-events-none">
                lock
              </span>
              <input
                type={showOld ? "text" : "password"}
                value={oldPass}
                onChange={(e) => setOldPass(e.target.value)}
                placeholder="Enter current password"
                className="w-full pl-11 pr-11 py-3.5 bg-ds-surface-container-lowest border border-ds-outline-variant rounded-xl focus:ring-2 focus:ring-ds-primary-container/30 focus:border-ds-primary-container transition-all outline-none text-ds-on-surface placeholder:text-ds-outline text-sm"
              />
              <button
                type="button"
                onClick={() => setShowOld(!showOld)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-ds-outline"
              >
                <span className="material-symbols-outlined text-xl">
                  {showOld ? "visibility_off" : "visibility"}
                </span>
              </button>
            </div>
          </div>

          {/* New Password */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-ds-on-surface-variant ml-1">New Password</label>
            <div className="relative">
              <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-ds-outline text-xl pointer-events-none">
                key
              </span>
              <input
                type={showNew ? "text" : "password"}
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                placeholder="Enter new password"
                className="w-full pl-11 pr-11 py-3.5 bg-ds-surface-container-lowest border border-ds-outline-variant rounded-xl focus:ring-2 focus:ring-ds-primary-container/30 focus:border-ds-primary-container transition-all outline-none text-ds-on-surface placeholder:text-ds-outline text-sm"
              />
              <button
                type="button"
                onClick={() => setShowNew(!showNew)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-ds-outline"
              >
                <span className="material-symbols-outlined text-xl">
                  {showNew ? "visibility_off" : "visibility"}
                </span>
              </button>
            </div>
            {newPass && (
              <div className="mt-2 space-y-1.5">
                <div className="flex gap-1">
                  {[1, 2, 3, 4].map((i) => (
                    <div
                      key={i}
                      className={`h-1 flex-1 rounded-full transition-all duration-300 ${i <= passwordStrength ? strengthColor : "bg-ds-surface-container-high"
                        }`}
                    />
                  ))}
                </div>
                <p className="text-xs text-ds-on-surface-variant">
                  Strength:{" "}
                  <span className={`font-semibold ${strengthTextColor}`}>
                    {strengthLabel}
                  </span>
                </p>
              </div>
            )}
          </div>

          {/* Confirm Password */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-ds-on-surface-variant ml-1">Confirm Password</label>
            <div className="relative">
              <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-ds-outline text-xl pointer-events-none">
                key
              </span>
              <input
                type="password"
                value={confirmPass}
                onChange={(e) => setConfirmPass(e.target.value)}
                placeholder="Confirm new password"
                className="w-full pl-11 pr-4 py-3.5 bg-ds-surface-container-lowest border border-ds-outline-variant rounded-xl focus:ring-2 focus:ring-ds-primary-container/30 focus:border-ds-primary-container transition-all outline-none text-ds-on-surface placeholder:text-ds-outline text-sm"
              />
            </div>
            {newPass && confirmPass && newPass !== confirmPass && (
              <p className="text-xs text-red-500 ml-1">Passwords don't match</p>
            )}
          </div>

          <button
            onClick={handleSave}
            disabled={saving}
            className="w-full py-3.5 rounded-xl text-sm font-bold text-white flex items-center justify-center gap-2 active:scale-[0.98] transition-all disabled:opacity-50"
            style={{ background: "var(--ds-primary-container)" }}
          >
            {saving ? (
              <>
                <span className="h-4 w-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                Updating…
              </>
            ) : (
              <>
                <span className="material-symbols-outlined text-lg">lock_reset</span>
                Update Password
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────────────── */
/*  Help & Support Modal                                                       */
/* ──────────────────────────────────────────────────────────────────────────── */

function HelpModal({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
      <div
        className="relative w-full max-w-lg bg-ds-surface-container-lowest rounded-t-3xl shadow-2xl max-h-[85vh] overflow-y-auto animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-center pt-3 pb-2">
          <div className="w-10 h-1 rounded-full bg-ds-outline-variant" />
        </div>

        <div className="px-5 pb-8 space-y-5">
          <div className="flex items-center justify-between">
            <h3
              className="text-lg font-extrabold text-ds-primary"
              style={{ fontFamily: "'Manrope', sans-serif" }}
            >
              Help &amp; Support
            </h3>
            <button
              onClick={onClose}
              className="p-2 rounded-full hover:bg-ds-surface-container-high transition-colors"
            >
              <span className="material-symbols-outlined text-xl text-ds-outline">close</span>
            </button>
          </div>

          {/* FAQ / support options */}
          {[
            {
              icon: "quiz",
              title: "FAQ",
              desc: "Find answers to commonly asked questions about plans, invoices, and features.",
            },
            {
              icon: "mail",
              title: "Email Support",
              desc: "Reach us at kanto065@gmail.com for any issues or feedback.",
            },
            {
              icon: "chat",
              title: "Live Chat",
              desc: "Chat with our support team. Available Sun–Thu, 10am–6pm BST.",
            },
            {
              icon: "bug_report",
              title: "Report a Bug",
              desc: "Found something broken? Let us know and we'll fix it ASAP.",
            },
          ].map((item) => (
            <button
              key={item.title}
              className="w-full flex items-start gap-4 p-4 rounded-xl border transition-all active:scale-[0.98]"
              style={{
                background: "var(--ds-surface-container-lowest)",
                borderColor: "var(--ds-outline-variant)",
              }}
            >
              <span
                className="material-symbols-outlined text-2xl mt-0.5"
                style={{ color: "var(--ds-primary-container)", fontVariationSettings: "'FILL' 1" }}
              >
                {item.icon}
              </span>
              <div className="flex-1 text-left">
                <p className="text-sm font-semibold text-ds-on-surface">{item.title}</p>
                <p className="text-xs text-ds-on-surface-variant mt-0.5 leading-relaxed">
                  {item.desc}
                </p>
              </div>
              <span className="material-symbols-outlined text-base text-ds-outline-variant mt-1">
                chevron_right
              </span>
            </button>
          ))}

          <div className="text-center pt-2">
            <p className="text-[10px] text-ds-outline">
              {import.meta.env.VITE_APP_NAME} v1.0.0 · Built with ♥ Kanto065@gmail.com
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────────────── */
/*  Shared Input Component                                                     */
/* ──────────────────────────────────────────────────────────────────────────── */

function InputField({
  icon,
  label,
  value,
  onChange,
  type = "text",
  multiline = false,
}: {
  icon: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  multiline?: boolean;
}) {
  const cls =
    "w-full pl-11 pr-4 py-3.5 bg-ds-surface-container-lowest border border-ds-outline-variant rounded-xl focus:ring-2 focus:ring-ds-primary-container/30 focus:border-ds-primary-container transition-all outline-none text-ds-on-surface placeholder:text-ds-outline text-sm";

  return (
    <div className="space-y-2">
      <label className="block text-xs font-semibold text-ds-on-surface-variant ml-1">
        {label}
      </label>
      <div className="relative">
        <span className="material-symbols-outlined absolute left-3 top-3.5 text-ds-outline text-xl pointer-events-none">
          {icon}
        </span>
        {multiline ? (
          <textarea
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={label}
            rows={3}
            className={cls + " resize-none"}
          />
        ) : (
          <input
            type={type}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={label}
            className={cls}
          />
        )}
      </div>
    </div>
  );
}