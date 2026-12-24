// Kasa Defteri — PWA sürümü
// Veri: Firebase Firestore (anlık senkron + çevrimdışı), giriş: Google (Firebase Auth), yedek: Google Drive (drive.file)
import { firebaseConfig } from "./firebase-config.js";
import * as IMP from "./importer.js";
import * as AST from "./assistant.js";

const FB = "https://www.gstatic.com/firebasejs/10.14.1/";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const DRIVE_FOLDER = "Kasa Defteri Yedek";
const DRIVE_FILE = "kasa-defteri-veri.json";

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const p2 = n => String(n).padStart(2, "0");
const iso = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const pd = s => { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return iso(d); };
const addMonths = (s, n) => { const d = pd(s), day = d.getDate(); const t = new Date(d.getFullYear(), d.getMonth() + n, 1); const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate(); t.setDate(Math.min(day, last)); return iso(t); };
const diffDays = (a, b) => Math.round((pd(b) - pd(a)) / 864e5);
/* --- taksit: alışveriş bir kez (toplam tutar) kaydedilir; analiz ve dönem hesabı aylara böler --- */
const instN = t => t && t.type === "gider" && +t.inst > 1 ? +t.inst : 0;
function instPieces(t) {
  const n = instN(t); if (!n) return [t];
  const per = Math.round(t.amount / n * 100) / 100;
  return Array.from({ length: n }, (_, i) => ({ ...t, amount: i === n - 1 ? Math.round((t.amount - per * (n - 1)) * 100) / 100 : per, date: addMonths(t.date, i), instK: i + 1, instOf: t.id }));
}
const MOVE_CAT = "Hesaplar arası"; // kendi hesapları arasındaki para: gelir/gider analizine girmez
const isMove = t => t && t.category === MOVE_CAT;
const spreadTx = list => list.filter(t => !isMove(t)).flatMap(instPieces);
const mySurname = () => { const n = (user && user.displayName) || ""; return n.trim().split(/\s+/).pop() || ""; };
// birleşmiş tutar: 79999799.99 → 799.99 (ekstrede iki sütun yan yana okunmuştu)
const splitDup = v => { const c = String(Math.round(Math.abs(v) * 100)), h = c.length / 2; return c.length >= 8 && c.length % 2 === 0 && c.slice(0, h) === c.slice(h) ? +c.slice(0, h) / 100 : null; };
const INST_OPTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15, 18, 24, 36];
function instInfo(d) { // ekstre satırı: "2/6 TAKSİT", "TAKSİT 2/6", "409,90 TL'LİK İŞLEMİN 2/2 TAKSİTİ"
  const U = String(d || "").toLocaleUpperCase("tr");
  const m = U.match(/(\d{1,2})\s*\/\s*(\d{1,2})\s*\.?\s*TAKS/) || U.match(/TAKS[İI]T\S*\s*:?\s*(?:NO\s*:?\s*)?(\d{1,2})\s*\/\s*(\d{1,2})/);
  if (!m) return null; const k = +m[1], n = +m[2]; if (!(n > 1 && n <= 48 && k >= 1 && k <= n)) return null;
  const tm = U.match(/([\d.]+,\d{2})\s*TL['’]?\s*L[İI]K/); return { k, n, total: tm ? IMP.parseAmount(tm[1]) : null };
}
let TODAY = iso(new Date());
const nf = new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf2 = new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY", maximumFractionDigits: 0 });
const cf = new Intl.NumberFormat("tr-TR", { notation: "compact", maximumFractionDigits: 1 });
const money = n => nf.format(n || 0);
const money0 = n => nf0.format(n || 0);
const signed = n => (n > 0 ? "+" : n < 0 ? "−" : "") + nf.format(Math.abs(n || 0));
const dfmt = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short" });
const mfmt = new Intl.DateTimeFormat("tr-TR", { month: "short" });
const mfmtL = new Intl.DateTimeFormat("tr-TR", { month: "long", year: "numeric" });
const tfmt = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dshort = s => dfmt.format(pd(s));
const parseAmt = v => { let s = String(v || "").replace(/[^\d.,-]/g, ""); if (s.includes(",")) s = s.replace(/\./g, "").replace(",", "."); else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ""); const n = parseFloat(s); return isFinite(n) ? Math.round(n * 1000) / 1000 : NaN; };
const uid8 = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)).replace(/-/g, "").slice(0, 16);
const sum = (a, f) => a.reduce((t, x) => t + (f(x) || 0), 0);
const ls = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { } }, del(k) { try { localStorage.removeItem(k); } catch (e) { } } };

const CATS = {
  gelir: ["Satış", "Hizmet geliri", "Danışmanlık", "Komisyon", "Faiz geliri", "Diğer gelir"],
  gider: ["Kira", "Personel", "Faturalar", "Lojistik", "Pazarlama", "Vergi / SGK", "Yazılım", "Ofis", "Ulaşım", "Market / Gıda", "Giyim", "Yapı market / Ev", "Elektronik", "Sağlık", "Kişisel bakım", "Eğlence / Abonelik", "Online alışveriş", "Eğitim", "Banka masrafı", "Diğer gider"]
};
const COLS = ["accounts", "contacts", "txns", "plans"];
const configured = firebaseConfig && firebaseConfig.apiKey && !/^BURAYA/.test(firebaseConfig.apiKey);

/* ---------- sample data (relative to today) ---------- */
function buildSample() {
  const A = [{ id: "a1", name: "Bankomat", group: "Ziraat", kind: "banka", opening: 42500 }, { id: "a4", name: "Yatırım hesabı", group: "Ziraat", kind: "yatırım", opening: 75000 },
    { id: "a2", name: "Ticari vadesiz", group: "Garanti BBVA", kind: "banka", opening: 18200 }, { id: "a5", name: "Bonus Kart", group: "Garanti BBVA", kind: "kredi kartı", opening: -6200, limit: 30000 },
    { id: "a6", name: "Altın hesabı", group: "Ziraat", kind: "birikim", asset: "GRA", opening: 25 }, { id: "a7", name: "Dolar hesabı", group: "Garanti BBVA", kind: "banka", asset: "USD", opening: 1500 },
    { id: "a3", name: "Nakit Kasa", group: "Nakit", kind: "nakit", opening: 3750 }, { id: "a8", name: "Çeyrekler", group: "Nakit", kind: "birikim", asset: "CEYREKALTIN", opening: 6 }];
  const C = [{ id: "c1", name: "Ayşe Yılmaz", kind: "müşteri", phone: "0532 000 00 01" }, { id: "c2", name: "Demir Lojistik", kind: "tedarikçi", phone: "" }, { id: "c3", name: "Kaya Gayrimenkul", kind: "tedarikçi", phone: "" }, { id: "c4", name: "Mert Kaplan", kind: "müşteri", phone: "" }, { id: "c5", name: "Elif Danışmanlık", kind: "müşteri", phone: "" }];
  const T = []; let k = 0; const now = pd(TODAY);
  const rnd = i => { const x = Math.sin(i * 9301 + 49297) * 233280; return x - Math.floor(x); };
  for (let m = 5; m >= 0; m--) {
    const base = new Date(now.getFullYear(), now.getMonth() - m, 1);
    const day = d => iso(new Date(base.getFullYear(), base.getMonth(), d));
    const push = o => { if (o.date <= TODAY) T.push({ id: "t" + (++k), ...o }); };
    push({ type: "gelir", amount: Math.round(26000 + rnd(m) * 14000), date: day(8), category: "Satış", accountId: "a1", contactId: "c1", note: "Aylık satış tahsilatı" });
    push({ type: "gelir", amount: Math.round(9000 + rnd(m + 3) * 6000), date: day(17), category: "Danışmanlık", accountId: "a2", contactId: "c5", note: "" });
    push({ type: "gelir", amount: Math.round(4000 + rnd(m + 7) * 5000), date: day(24), category: "Hizmet geliri", accountId: "a3", contactId: "c4", note: "" });
    push({ type: "gider", amount: 15000, date: day(5), category: "Kira", accountId: "a1", contactId: "c3", note: "Ofis kirası" });
    push({ type: "gider", amount: 18000, date: day(28), category: "Personel", accountId: "a1", contactId: "", note: "Maaş ödemesi" });
    push({ type: "gider", amount: Math.round(3200 + rnd(m + 11) * 2200), date: day(12), category: "Lojistik", accountId: "a2", contactId: "c2", note: "" });
    push({ type: "gider", amount: Math.round(1600 + rnd(m + 13) * 900), date: day(15), category: "Faturalar", sub: "Elektrik", accountId: "a2", contactId: "", note: "ENERJISA ELEKTRIK" });
    push({ type: "gider", amount: Math.round(900 + rnd(m + 21) * (m === 0 ? 6800 : 2200)), date: day(9), category: "Giyim", sub: "Kıyafet", accountId: "a1", contactId: "", note: m % 2 ? "LC WAIKIKI ISTANBUL" : "KOTON AVM" });
    push({ type: "gider", amount: Math.round(2400 + rnd(m + 23) * 1600), date: day(13), category: "Market / Gıda", sub: "Market", accountId: "a1", contactId: "", note: "MIGROS KADIKOY" });
    push({ type: "gider", amount: Math.round(700 + rnd(m + 27) * 900), date: day(21), category: "Market / Gıda", sub: "Restoran / Kafe", accountId: "a3", contactId: "", note: "STARBUCKS" });
    if (m % 2 === 0) push({ type: "gider", amount: Math.round(600 + rnd(m + 29) * 2600), date: day(18), category: "Yapı market / Ev", sub: "Malzeme / hırdavat", accountId: "a2", contactId: "", note: "KOCTAS ATASEHIR" });
    push({ type: "gider", amount: Math.round(300 + rnd(m + 31) * 500), date: day(16), category: "Sağlık", sub: "Eczane", accountId: "a3", contactId: "", note: "ECZANE" });
    push({ type: "gider", amount: Math.round(1500 + rnd(m + 17) * 2500), date: day(20), category: "Pazarlama", accountId: "a3", contactId: "", note: "Sosyal medya reklamı" });
  }
  T.push({ id: "t" + (++k), type: "transfer", amount: 5000, date: addDays(TODAY, -6), category: "Transfer", accountId: "a1", toAccountId: "a3", contactId: "", note: "Kasaya nakit" });
  const P = [
    { id: "p1", dir: "tahsilat", amount: 3400, due: addDays(TODAY, -4), contactId: "c1", category: "Satış", note: "Fatura #2041", repeat: "yok", status: "bekliyor" },
    { id: "p2", dir: "ödeme", amount: 1850, due: addDays(TODAY, 3), contactId: "", category: "Faturalar", note: "Elektrik", repeat: "aylık", status: "bekliyor" },
    { id: "p3", dir: "tahsilat", amount: 12500, due: addDays(TODAY, 5), contactId: "c1", category: "Satış", note: "Fatura #2057", repeat: "yok", status: "bekliyor" },
    { id: "p4", dir: "ödeme", amount: 4200, due: addDays(TODAY, 9), contactId: "c2", category: "Lojistik", note: "Kargo faturası", repeat: "yok", status: "bekliyor" },
    { id: "p5", dir: "tahsilat", amount: 8750, due: addDays(TODAY, 12), contactId: "c4", category: "Hizmet geliri", note: "", repeat: "yok", status: "bekliyor" },
    { id: "p6", dir: "ödeme", amount: 15000, due: addMonths(iso(new Date(now.getFullYear(), now.getMonth(), 5)), 1), contactId: "c3", category: "Kira", note: "Ofis kirası", repeat: "aylık", status: "bekliyor" },
    { id: "p7", dir: "ödeme", amount: 6800, due: addDays(TODAY, 20), contactId: "", category: "Vergi / SGK", note: "KDV + SGK", repeat: "yok", status: "bekliyor" },
    { id: "p8", dir: "ödeme", amount: 18000, due: addDays(TODAY, 26), contactId: "", category: "Personel", note: "Maaş", repeat: "aylık", status: "bekliyor" },
    { id: "p9", dir: "tahsilat", amount: 22000, due: addDays(TODAY, 28), contactId: "c5", category: "Danışmanlık", note: "Proje 2. hakediş", repeat: "yok", status: "bekliyor" }
  ];
  return { accounts: A, contacts: C, txns: T, plans: P };
}

/* ---------- state ---------- */
const emptyState = () => ({ accounts: [], contacts: [], txns: [], plans: [] });
let S = emptyState();
let mode = "loading"; // loading | demo | signedout | live | empty
let fb = null, db = null, auth = null, user = null, meta = {};
const unsubs = [];
const ui = { tab: new URLSearchParams(location.search).get("tab") || ls.get("kd-tab") || "ozet", q: "", ftype: "", facc: "", planView: "bekliyor", priv: ls.get("kd-priv") === "1", period: ls.get("kd-repper") || "30-gun", anScope: ls.get("kd-anscope") || "all", anSel: (() => { try { return JSON.parse(ls.get("kd-ansel") || "[]"); } catch (e) { return []; } })(), anPeriod: ls.get("kd-anper") || "", accView: null, accPer: "30-gun", accQ: "", accType: "", selMode: false, sel: new Set() };

const acc = id => S.accounts.find(a => a.id === id);
const con = id => S.contacts.find(c => c.id === id);
// Kart/kredi hesaplarında bankadan alınan "kalan limit" bir sabit noktadır (syncBal @ syncDate):
// o tarihe kadarki işlemler bankanın rakamına zaten dahildir; yalnızca sonraki işlemler bakiyeyi değiştirir.
const anchored = a => a && a.syncDate && a.syncBal != null;
function balanceOf(a) {
  const anc = anchored(a), skip = anc ? new Set(a.syncIds || []) : null;
  let b = anc ? +a.syncBal : (+a.opening || 0);
  for (const t of S.txns) {
    if (anc && (t.date < a.syncDate || (t.date === a.syncDate && skip.has(t.id)) || (t.date === a.syncDate && t.importKey))) continue;
    if (t.type === "gelir" && t.accountId === a.id) b += t.amount;
    else if (t.type === "gider" && t.accountId === a.id) b -= t.amount;
    else if (t.type === "transfer") { if (t.accountId === a.id) b -= t.amount; if (t.toAccountId === a.id) b += (t.toAmount != null ? t.toAmount : t.amount); }
  }
  return b;
}
// a.excl: toplamlara (net pozisyon, varlıklar) dahil değil · a.hide: Özet'te gösterilmez
const inTotal = a => !a.excl;
const totalCash = () => sum(S.accounts.filter(inTotal), a => valueTRY(a));
const exclTotal = () => sum(S.accounts.filter(a => a.excl), a => valueTRY(a));
/* --- para birimleri ve kıymetli madenler --- */
const ASSETS = [
  ["TRY", "Türk lirası", "₺", "Para"], ["USD", "ABD doları", "$", "Para"], ["EUR", "Euro", "€", "Para"], ["GBP", "İngiliz sterlini", "£", "Para"], ["CHF", "İsviçre frangı", "CHF", "Para"], ["SAR", "Suudi riyali", "SAR", "Para"],
  ["GRA", "Gram altın (24 ayar)", "gr", "Altın"], ["YIA", "22 ayar bilezik", "gr", "Altın"], ["18AYARALTIN", "18 ayar altın", "gr", "Altın"], ["14AYARALTIN", "14 ayar altın", "gr", "Altın"],
  ["CEYREKALTIN", "Çeyrek altın", "adet", "Altın"], ["YARIMALTIN", "Yarım altın", "adet", "Altın"], ["TAMALTIN", "Tam altın", "adet", "Altın"], ["CUMHURIYETALTINI", "Cumhuriyet altını", "adet", "Altın"],
  ["ATAALTIN", "Ata altın", "adet", "Altın"], ["RESATALTIN", "Reşat altın", "adet", "Altın"], ["GREMSEALTIN", "Gremse altın", "adet", "Altın"],
  ["GUMUS", "Gümüş", "gr", "Gümüş"]
];
const assetOf = code => ASSETS.find(x => x[0] === code) || ASSETS[0];
const accAsset = a => (a && a.asset) || "TRY";
const unitOf = code => assetOf(code)[2];
const DEMO_RATES = { USD: 49.03, EUR: 55.63, GBP: 65.9, CHF: 61.5, SAR: 13.07, GRA: 6606, YIA: 6040, "18AYARALTIN": 4950, "14AYARALTIN": 3860, CEYREKALTIN: 10850, YARIMALTIN: 21700, TAMALTIN: 43300, CUMHURIYETALTINI: 44100, ATAALTIN: 45200, RESATALTIN: 45500, GREMSEALTIN: 108000, GUMUS: 96.7 };
const RATES = { auto: {}, date: null, fetchedAt: 0, manual: {}, failed: false };
try { const c = JSON.parse(ls.get("kd-rates") || "null"); if (c && c.auto) Object.assign(RATES, { auto: c.auto, date: c.date, fetchedAt: c.fetchedAt || 0 }); } catch (e) { }
try { RATES.manual = JSON.parse(ls.get("kd-manual-rates") || "{}"); } catch (e) { }
const RATE_URL = "https://finans.truncgil.com/v4/today.json";
async function fetchRates(force) {
  if (!force && RATES.fetchedAt && Date.now() - RATES.fetchedAt < 15 * 60e3) return;
  try {
    const r = await fetch(RATE_URL, { cache: "no-store" }); if (!r.ok) throw new Error(r.status);
    // Sunucu bazen JSON'u yarım gönderiyor (dosya sonu kesik): önce düzgün ayrıştır, olmazsa her kuru metinden tek tek oku
    const txt = await r.text(), auto = {}; let j = null; try { j = JSON.parse(txt); } catch (_) { }
    for (const [code] of ASSETS) {
      if (code === "TRY") continue;
      let v = j && j[code] ? +j[code].Buying : NaN;
      if (!(v > 0)) { const m = txt.match(new RegExp('"' + code + '"\\s*:\\s*\\{[^}]*?"Buying"\\s*:\\s*"?([\\d.]+)')); if (m) v = +m[1]; }
      if (v > 0) auto[code] = v;
    }
    if (!j) j = { Update_Date: (txt.match(/"Update_Date"\s*:\s*"([^"]+)"/) || [])[1] };
    if (!Object.keys(auto).length) throw new Error("boş");
    Object.assign(RATES, { auto, date: j.Update_Date || new Date().toISOString(), fetchedAt: Date.now(), failed: false, retries: 0 });
    ls.set("kd-rates", JSON.stringify({ auto, date: RATES.date, fetchedAt: RATES.fetchedAt }));
    if (force) toast("Kurlar güncellendi");
  } catch (e) {
    // yedek: dövizler için ikinci kaynak (altın kurları son bilinen / elle girilen değerle kalır)
    try {
      const r2 = await fetch("https://open.er-api.com/v6/latest/TRY", { cache: "no-store" }); const j2 = await r2.json();
      if (j2 && j2.rates) { const auto = { ...RATES.auto }; for (const c of ["USD", "EUR", "GBP", "CHF", "SAR"]) if (+j2.rates[c] > 0) auto[c] = Math.round(1 / j2.rates[c] * 10000) / 10000;
        Object.assign(RATES, { auto, fetchedAt: Date.now() - 10 * 60e3, failed: true }); ls.set("kd-rates", JSON.stringify({ auto, date: RATES.date, fetchedAt: RATES.fetchedAt })); }
    } catch (_) { RATES.failed = true; }
    if (!force && (RATES.retries || 0) < 2) { RATES.retries = (RATES.retries || 0) + 1; setTimeout(() => { RATES.fetchedAt = 0; fetchRates(); }, 45e3 * RATES.retries); }
    if (force) toast("Altın kurları şu an alınamadı; son bilinen kurlar kullanılıyor. İstersen Kurlar ekranından elle gir.");
  }
  render(); if ($("#ratesPanel")) ratesPanel();
}
const rateOf = code => code === "TRY" ? 1 : (+RATES.manual[code] || RATES.auto[code] || DEMO_RATES[code] || null);
const rateSource = code => code === "TRY" ? "" : +RATES.manual[code] ? "elle" : RATES.auto[code] ? "canlı" : "örnek";
const valueTRY = a => { const r = rateOf(accAsset(a)); return r == null ? 0 : balanceOf(a) * r; };
const usesForeign = () => S.accounts.some(a => accAsset(a) !== "TRY");
const nfU = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 3 });
function fmtAsset(n, code) {
  code = code || "TRY";
  if (code === "TRY") return money(n);
  const [, , unit, grp] = assetOf(code);
  if (grp === "Para") { try { return new Intl.NumberFormat("tr-TR", { style: "currency", currency: code, maximumFractionDigits: 2 }).format(n || 0); } catch (e) { return nfU.format(n || 0) + " " + unit; } }
  return nfU.format(n || 0) + " " + unit;
}
const txAsset = t => accAsset(acc(t.accountId));
const FX_CURS = ["TRY", "USD", "EUR", "GBP", "CHF", "SAR"];
const txTRY = t => { const c = txAsset(t); if (c === "TRY") return t.amount; return t.amount * (+t.rate || rateOf(c) || 0); };
const assetOptions = sel => ["Para", "Altın", "Gümüş"].map(g => `<optgroup label="${g}">${ASSETS.filter(x => x[3] === g).map(([c, l, u]) => `<option value="${c}" ${c === (sel || "TRY") ? "selected" : ""}>${esc(l)}${u.length <= 4 && g !== "Para" ? " (" + u + ")" : ""}</option>`).join("")}</optgroup>`).join("");

/* --- kategoriler ve alt kategoriler --- */
const DEFAULT_SUBS = { "Giyim": ["Kıyafet", "Ayakkabı", "Aksesuar"], "Yapı market / Ev": ["Malzeme / hırdavat", "Mobilya / dekorasyon", "Ev tekstili"], "Sağlık": ["Eczane", "Hastane / doktor"], "Eğlence / Abonelik": ["Dijital abonelik", "Sinema / etkinlik"], "Elektronik": ["Telefon / bilgisayar", "Beyaz eşya"], "Faturalar": ["Elektrik", "Su", "Doğalgaz", "İnternet", "Telefon"], "Ulaşım": ["Akaryakıt", "Toplu taşıma", "Otopark / HGS", "Araç bakım"], "Market / Gıda": ["Market", "Restoran / Kafe"], "Vergi / SGK": ["SGK", "Vergi"], "Personel": ["Maaş", "Prim"], "Pazarlama": ["Reklam", "Basılı malzeme"], "Yazılım": ["Abonelik"], "Banka masrafı": ["Kart aidatı", "EFT / havale"] };
const defaultCats = () => ({ gelir: CATS.gelir.map(n => ({ n, s: [...(DEFAULT_SUBS[n] || [])] })), gider: CATS.gider.map(n => ({ n, s: [...(DEFAULT_SUBS[n] || [])] })) });
function catsObj() {
  if (live() && meta.cats && meta.cats.gelir) return meta.cats;
  if (!live()) { try { const c = JSON.parse(ls.get("kd-cats") || "null"); if (c && c.gelir) return c; } catch (e) { } }
  return defaultCats();
}
function saveCats(o) {
  if (live()) { meta.cats = o; fb.fs.setDoc(metaRef(), { cats: clean(o) }, { merge: true }).catch(e => toast(failMsg(e))); }
  else ls.set("kd-cats", JSON.stringify(o));
  render();
}
const catKind = type => type === "gelir" || type === "tahsilat" ? "gelir" : "gider";
function catNames(type) {
  const k = catKind(type), list = catsObj()[k].map(c => c.n);
  const used = [...S.txns.filter(t => t.type === k), ...S.plans.filter(p => catKind(p.dir) === k)].map(t => t.category).filter(Boolean);
  return [...new Set([...list, ...used, MOVE_CAT])].filter(c => c !== "Transfer");
}
const subsOf = (type, cat) => (catsObj()[catKind(type)].find(c => c.n === cat) || { s: [] }).s;
const catLabel = t => t.sub ? `${t.category} › ${t.sub}` : (t.category || "");
const catOptions = (type, sel) => catNames(type).map(c => `<option ${c === sel ? "selected" : ""}>${esc(c)}</option>`).join("") + `<option value="__new">＋ Yeni kategori…</option>`;
const subOptions = (type, cat, sel) => `<option value="">— yok —</option>` + [...new Set([...subsOf(type, cat), ...(sel ? [sel] : [])])].map(s => `<option ${s === sel ? "selected" : ""}>${esc(s)}</option>`).join("") + (cat && cat !== "__new" ? `<option value="__new">＋ Yeni alt kategori…</option>` : "");
const catFields = (type, cat, sub) => {
  const c = cat || catNames(type)[0] || "";
  return `<div class="f2"><label>Kategori<select id="f-cat" data-ctype="${catKind(type)}">${catOptions(type, c)}</select><input id="f-cat-new" placeholder="Yeni kategori adı" hidden></label>
    <label>Alt kategori<select id="f-sub">${subOptions(type, c, sub)}</select><input id="f-sub-new" placeholder="Yeni alt kategori adı" hidden></label></div>`;
};
function resolveCat(f, type) {
  const k = catKind(type), o = JSON.parse(JSON.stringify(catsObj())); let changed = false;
  let cat = f.querySelector("#f-cat").value, sub = f.querySelector("#f-sub")?.value || "";
  if (cat === "__new") { cat = (f.querySelector("#f-cat-new").value || "").trim(); if (!cat) return null; if (!o[k].some(c => c.n === cat)) { o[k].push({ n: cat, s: [] }); changed = true; } }
  if (sub === "__new") { sub = (f.querySelector("#f-sub-new").value || "").trim(); }
  if (sub) { let c = o[k].find(x => x.n === cat); if (!c) { c = { n: cat, s: [] }; o[k].push(c); changed = true; } if (!c.s.includes(sub)) { c.s.push(sub); changed = true; } }
  if (changed) saveCats(o);
  return { category: cat || "Diğer", sub };
}

const accName = a => { const g = groupOf(a); return a.name.toLocaleUpperCase("tr").includes(g.toLocaleUpperCase("tr")) || g === "Nakit" || g === "Diğer hesaplar" ? a.name : `${g} ${a.name}`; };
/* --- hesap grupları (banka bazında) --- */
const KINDS = [["nakit", "Nakit (cüzdan / kasa / ev)"], ["bes", "BES / emeklilik"], ["banka", "Vadesiz / bankomat"], ["vadeli", "Vadeli mevduat"], ["yatırım", "Yatırım hesabı"], ["kredi kartı", "Kredi kartı"], ["kredi", "Kredi / KMH"], ["birikim", "Birikim / altın / döviz"]];
const isCash = a => a && a.kind === "nakit";
const cashTotal = () => sum(S.accounts.filter(a => isCash(a) && inTotal(a)), valueTRY);
const kindLabel = k => (KINDS.find(x => x[0] === k) || [k, k || "Hesap"])[1].replace(/ \(.*\)$/, "");
const KNOWN_BANKS = ["Ziraat", "Halkbank", "VakıfBank", "Vakıfbank", "Garanti BBVA", "Garanti", "İş Bankası", "Türkiye İş Bankası", "Yapı Kredi", "Akbank", "QNB", "Finansbank", "Denizbank", "DenizBank", "Enpara", "TEB", "ING", "HSBC", "Şekerbank", "Fibabanka", "Odeabank", "Kuveyt Türk", "Albaraka", "Türkiye Finans", "Ziraat Katılım", "Vakıf Katılım", "Emlak Katılım", "Papara", "Midas", "ininal", "Param", "Burgan", "Alternatif Bank", "Anadolubank", "ICBC", "Colendi", "Hayat Finans"];
const CANON = { "Garanti": "Garanti BBVA", "Türkiye İş Bankası": "İş Bankası", "Vakıfbank": "VakıfBank", "DenizBank": "Denizbank", "Finansbank": "QNB" };
function inferGroup(name) {
  const n = " " + IMP.up(name || "").replace(/[^\p{L}\p{N}]+/gu, " ") + " ";
  const hit = KNOWN_BANKS.filter(b => n.includes(" " + IMP.up(b) + " ")).sort((x, y) => y.length - x.length)[0];
  return hit ? (CANON[hit] || hit) : "";
}
const groupOf = a => (a.group && a.group.trim()) || inferGroup(a.name) || (a.kind === "nakit" ? "Nakit" : "Diğer hesaplar");
function accountGroups() {
  const m = new Map();
  for (const a of S.accounts) { const g = groupOf(a); if (!m.has(g)) m.set(g, []); m.get(g).push(a); }
  const order = ["banka", "vadeli", "yatırım", "birikim", "bes", "kredi kartı", "kredi", "nakit"];
  const out = [...m.entries()].map(([name, list]) => {
    list.sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind) || x.name.localeCompare(y.name, "tr"));
    const bals = list.filter(inTotal).map(valueTRY);
    return { name, list, total: sum(list, valueTRY), inc: sum(bals, x => x), assets: sum(bals, x => x > 0 ? x : 0), debts: sum(bals, x => x < 0 ? -x : 0),
      allEx: list.every(a => a.excl), allHide: list.every(a => a.hide), exN: list.filter(a => a.excl).length, hideN: list.filter(a => a.hide).length };
  });
  const rank = g => g.list.every(isCash) ? 0 : g.name === "Diğer hesaplar" ? 2 : 1; // nakit en üstte
  return out.sort((x, y) => rank(x) - rank(y) || y.assets + y.debts - (x.assets + x.debts));
}
const groupNames = () => [...new Set(S.accounts.map(groupOf).concat(KNOWN_BANKS.map(b => CANON[b] || b)))];
const pending = () => S.plans.filter(p => p.status !== "tamam");
const billLateN = () => { try { return billRows(TODAY.slice(0, 7)).filter(r => r.st === "late").length; } catch (e) { return 0; } };
const recv = () => sum(pending().filter(p => p.dir === "tahsilat"), p => p.amount);
const pay = () => sum(pending().filter(p => p.dir === "ödeme"), p => p.amount);
function projection(days) {
  const pts = []; let bal = totalCash();
  const bl = []; { const m0 = TODAY.slice(0, 7); for (const m of [m0, mAdd(m0, 1), mAdd(m0, 2)]) for (const r of billRows(m)) if (!r.pay && r.exp) bl.push({ due: r.due < TODAY ? TODAY : r.due, dir: "ödeme", amount: r.exp }); }
  const pl = pending().concat(bl).sort((a, b) => a.due < b.due ? -1 : 1); let i = 0;
  for (let d = 0; d <= days; d++) {
    const day = addDays(TODAY, d);
    while (i < pl.length && pl[i].due <= day) { bal += pl[i].dir === "tahsilat" ? pl[i].amount : -pl[i].amount; i++; }
    pts.push({ day, bal });
  }
  return pts;
}

/* ---------- storage layer ---------- */
const live = () => mode === "live" || mode === "empty";
const colRef = c => fb.fs.collection(db, "users", user.uid, c);
const docRef = (c, id) => fb.fs.doc(db, "users", user.uid, c, id);
const metaRef = () => fb.fs.doc(db, "users", user.uid);
const clean = o => JSON.parse(JSON.stringify(o));
function saveDemo() { if (mode === "demo") ls.set("kd-demo", JSON.stringify(S)); }

// Firestore yazmaları çevrimdışıyken de anında yerel görünür; sunucu onayı arka planda gelir, o yüzden beklenmez.
function put(col, obj) {
  const { id, ...data } = obj;
  if (live()) {
    fb.fs.setDoc(docRef(col, id), clean(data)).catch(e => toast(failMsg(e)));
    Drive.dirty();
  } else {
    const arr = S[col], i = arr.findIndex(x => x.id === id); if (i >= 0) arr[i] = obj; else arr.push(obj);
    saveDemo(); render();
  }
}
function remove(col, id) {
  if (live()) { fb.fs.deleteDoc(docRef(col, id)).catch(e => toast(failMsg(e))); Drive.dirty(); }
  else { S[col] = S[col].filter(x => x.id !== id); saveDemo(); render(); }
}
async function batchWrite(ops) { // ops: [{type:'set'|'delete', col, id, data}]
  for (let i = 0; i < ops.length; i += 400) {
    const b = fb.fs.writeBatch(db);
    for (const o of ops.slice(i, i + 400)) {
      if (o.type === "set") b.set(o.ref || docRef(o.col, o.id), clean(o.data), o.merge ? { merge: true } : undefined);
      else b.delete(o.ref || docRef(o.col, o.id));
    }
    const p = b.commit();
    if (navigator.onLine) await p; else p.catch(e => toast(failMsg(e)));
  }
}
function failMsg(e) {
  const c = e && e.code;
  if (c === "permission-denied") return "Bu işlem için yetkin yok. Firestore kurallarını kontrol et.";
  if (c === "resource-exhausted") return "Günlük ücretsiz kullanım sınırı doldu. Yarın tekrar dene.";
  if (c === "unavailable") return "Sunucuya ulaşılamıyor. Kayıt internet gelince gönderilecek.";
  return "Kaydedilemedi: " + ((e && e.message) || "bilinmeyen hata");
}
async function safe(fn, okMsg) { try { await fn(); if (okMsg) toast(okMsg); return true; } catch (e) { toast(failMsg(e)); return false; } }

/* ---------- Firebase boot ---------- */
async function loadFirebase() {
  const [app, au, fs] = await Promise.all([import(FB + "firebase-app.js"), import(FB + "firebase-auth.js"), import(FB + "firebase-firestore.js")]);
  return { app, au, fs };
}
async function boot() {
  if (!configured) {
    mode = "demo";
    try { const d = JSON.parse(ls.get("kd-demo") || "null"); S = d && d.accounts ? d : buildSample(); } catch (e) { S = buildSample(); }
    showApp(); return;
  }
  try { fb = await loadFirebase(); }
  catch (e) { renderLogin("Bağlantı kurulamadı. İnternetini kontrol edip sayfayı yenile."); return; }
  const app = fb.app.initializeApp(firebaseConfig); fb.appInst = app;
  try {
    db = fb.fs.initializeFirestore(app, { localCache: fb.fs.persistentLocalCache({ tabManager: fb.fs.persistentMultipleTabManager() }) });
  } catch (e) { db = fb.fs.getFirestore(app); }
  auth = fb.au.getAuth(app);
  auth.languageCode = "tr";
  fb.au.onAuthStateChanged(auth, u => {
    unsubs.splice(0).forEach(f => f());
    user = u;
    if (!u) { mode = "signedout"; S = emptyState(); renderLogin(); return; }
    mode = "loading"; S = emptyState(); showApp(); subscribe();
    Drive.init();
    setTimeout(() => gmailAutoImport(), 8000);
    setTimeout(() => { syncReminders(); notifyDue(); pushToken().then(ok => { if (ok) render(); }); }, 5000);
  });
}
function subscribe() {
  const got = new Set(), L = {};
  COLS.forEach(col => {
    unsubs.push(fb.fs.onSnapshot(colRef(col), snap => {
      const rows = snap.docs.map(x => ({ id: x.id, ...x.data() }));
      if (got.size < COLS.length) { L[col] = rows; got.add(col); if (got.size === COLS.length) { S = { ...L }; decide(); } }
      else { S[col] = rows; decide(); }
    }, e => toast(failMsg(e))));
  });
  unsubs.push(fb.fs.onSnapshot(metaRef(), s => { meta = s.exists() ? s.data() : {}; Drive.fromMeta(meta); setTimeout(() => Bridge.tick(), 3000); if (meta.manualRates) { RATES.manual = meta.manualRates; ls.set("kd-manual-rates", JSON.stringify(meta.manualRates)); } render(); }, () => { }));
}
function decide() { mode = COLS.every(c => S[c].length === 0) ? "empty" : "live"; render(); }

const provider = () => { const p = new fb.au.GoogleAuthProvider(); p.addScope(DRIVE_SCOPE); p.setCustomParameters({ prompt: "select_account" }); return p; };
async function signIn() {
  try {
    const res = await fb.au.signInWithPopup(auth, provider());
    Drive.takeToken(fb.au.GoogleAuthProvider.credentialFromResult(res));
  } catch (e) {
    const c = e && e.code;
    if (c === "auth/popup-closed-by-user" || c === "auth/cancelled-popup-request") return;
    if (c === "auth/popup-blocked") { toast("Açılır pencere engellendi. Tarayıcı ayarlarından bu siteye izin ver."); return; }
    if (c === "auth/unauthorized-domain") { renderLogin("Bu adres Firebase'de yetkili değil. Firebase → Authentication → Ayarlar → Yetkili alan adları listesine bu siteyi ekle."); return; }
    if (c === "auth/operation-not-allowed") { renderLogin("Google ile giriş Firebase'de açık değil. Authentication → Oturum açma yöntemi → Google'ı etkinleştir."); return; }
    toast("Giriş yapılamadı: " + ((e && e.message) || c || "bilinmeyen hata"));
  }
}
async function signOutNow() {
  Drive.forget();
  ls.del("kd-gmail-token"); Gmail.token = null; Gmail.list = null;
  await fb.au.signOut(auth);
  closeSheet();
}

/* ---------- seed / wipe / import ---------- */
async function seedSample() {
  const smp = buildSample(), ops = [{ type: "set", ref: metaRef(), data: { sample: true, created: TODAY }, merge: true }];
  for (const col of COLS) for (const o of smp[col]) { const { id, ...d } = o; ops.push({ type: "set", col, id, data: d }); }
  const ok = await safe(() => batchWrite(ops), "Örnek veriler yüklendi");
  if (ok) Drive.dirty();
  return ok;
}
async function wipeAll() {
  if (mode === "demo") { S = emptyState(); saveDemo(); render(); toast("Tüm kayıtlar silindi"); return true; }
  const ops = [];
  for (const col of COLS) for (const o of S[col]) ops.push({ type: "delete", col, id: o.id });
  ops.push({ type: "set", ref: metaRef(), data: { sample: false }, merge: true });
  const ok = await safe(() => batchWrite(ops), "Tüm kayıtlar silindi");
  if (ok) Drive.dirty();
  return ok;
}
function validData(d) { return d && typeof d === "object" && COLS.every(c => !d[c] || Array.isArray(d[c])) && COLS.some(c => Array.isArray(d[c])); }
async function importData(d, label) {
  if (!validData(d)) { toast("Dosya Kasa Defteri verisi içermiyor."); return false; }
  if (mode === "demo") { S = emptyState(); for (const c of COLS) S[c] = (d[c] || []).filter(x => x && x.id).map(x => ({ ...x, id: String(x.id) })); saveDemo(); render(); toast(label + " yüklendi"); return true; }
  const ops = [];
  for (const col of COLS) {
    const keep = new Set((d[col] || []).map(x => x && String(x.id)));
    for (const o of S[col]) if (!keep.has(o.id)) ops.push({ type: "delete", col, id: o.id });
    for (const o of (d[col] || [])) { if (!o || !o.id) continue; const { id, ...rest } = o; ops.push({ type: "set", col, id: String(id), data: rest }); }
  }
  ops.push({ type: "set", ref: metaRef(), data: { sample: false, imported: new Date().toISOString() }, merge: true });
  const ok = await safe(() => batchWrite(ops), label + " yüklendi");
  if (ok) Drive.dirty();
  return ok;
}
function snapshotData() {
  return { app: "kasa-defteri", version: 1, savedAt: new Date().toISOString(), accounts: S.accounts.map(x => ({ ...x })), contacts: S.contacts.map(x => ({ ...x })), txns: S.txns.map(x => ({ ...x })), plans: S.plans.map(x => ({ ...x })), bills: billsArr() };
}

/* ---------- Gmail'den ekstre (gmail.readonly, yalnızca okuma; izin sadece bu düğmeye basınca istenir) ---------- */
const GMAIL_Q = '(ekstre OR "hesap hareket" OR "hesap özeti" OR "hesap ozeti" OR "kart özeti" OR "e-ekstre") newer_than:120d';
const Gmail = {
  token: null, exp: 0, list: null, busy: false, err: "",
  load() { try { const t = JSON.parse(ls.get("kd-gmail-token") || "null"); if (t && user && t.uid === user.uid && t.exp > Date.now() + 60000) { this.token = t.token; this.exp = t.exp; } } catch (e) { } },
  valid() { return this.token && this.exp > Date.now() + 30000; },
  async authorize() {
    try {
      const p = provider(); p.addScope(GMAIL_SCOPE);
      const res = await fb.au.reauthenticateWithPopup(user, p), cred = fb.au.GoogleAuthProvider.credentialFromResult(res);
      if (!cred || !cred.accessToken) throw new Error("izin alınamadı");
      this.token = cred.accessToken; this.exp = Date.now() + 55 * 60 * 1000;
      ls.set("kd-gmail-token", JSON.stringify({ uid: user.uid, token: this.token, exp: this.exp }));
      Drive.takeToken(cred); // aynı jeton Drive için de geçerli
      return true;
    } catch (e) { if (e && e.code !== "auth/popup-closed-by-user") toast("Gmail izni alınamadı: " + (e.message || e.code)); return false; }
  },
  async api(path) {
    const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/" + path, { headers: { Authorization: "Bearer " + this.token } });
    if (r.status === 401) { this.token = null; ls.del("kd-gmail-token"); const e = new Error("Gmail izninin süresi doldu"); e.status = 401; throw e; }
    if (!r.ok) { let m = ""; try { m = (await r.json()).error.message; } catch (_) { } const e = new Error(m || "Gmail hatası " + r.status); e.status = r.status; throw e; }
    return r.json();
  },
  errText(e) {
    if (e && e.status === 401) return "Gmail izninin süresi doldu. Yeniden bağlan.";
    if (e && e.status === 403) return "Gmail erişimi reddedildi. Google Cloud'da Gmail API'yi etkinleştir (README › Gmail).";
    return (e && e.message) || "Gmail okunamadı";
  },
  parts(p, out = []) { if (!p) return out; if (p.filename && p.body && p.body.attachmentId) out.push({ name: p.filename, mime: p.mimeType, id: p.body.attachmentId, size: p.body.size || 0 }); (p.parts || []).forEach(x => this.parts(x, out)); return out; },
  html(p) { if (!p) return ""; if (p.mimeType === "text/html" && p.body && p.body.data) return b64u(p.body.data, true); for (const x of p.parts || []) { const h = this.html(x); if (h) return h; } return ""; },
  async search(q) {
    this.busy = true; this.err = ""; gmailPanel();
    try {
      const r = await this.api("messages?maxResults=25&q=" + encodeURIComponent(q));
      const msgs = await Promise.all((r.messages || []).map(m => this.api("messages/" + m.id + "?format=full")));
      this.list = msgs.map(m => { const h = n => ((m.payload.headers || []).find(x => x.name.toLowerCase() === n) || {}).value || "";
        return { id: m.id, from: h("from"), subject: h("subject"), date: new Date(+m.internalDate), files: this.parts(m.payload).filter(f => /\.(pdf|xlsx?|csv|ods|html?|png|jpe?g|webp)$/i.test(f.name)), hasHtml: /<table/i.test(this.html(m.payload)), payload: m.payload };
      });
    } catch (e) { this.err = this.errText(e); }
    this.busy = false; gmailPanel();
  }
};
function b64u(s, text) { const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/")); const u = Uint8Array.from(bin, c => c.charCodeAt(0)); return text ? new TextDecoder().decode(u) : u; }
const gmailSender = f => ((f || "").match(/<([^>]+)>/) || [, f || ""])[1].toLowerCase();
const gmailPat = (from, name) => gmailSender(from) + "|" + IMP.up(name || "eposta").replace(/[0-9]+/g, "#").replace(/\s+/g, "");
const gmailDone = () => { try { return JSON.parse(ls.get("kd-gmail-done") || "{}"); } catch (e) { return {}; } };
function gmailPanel() {
  if (!live()) { openSheet("Gmail'den ekstre", `<div class="form"><p style="margin:0">Gmail bağlantısı için Google hesabınla giriş yapmış olman gerekir. Deneme modunda çalışmaz.</p></div>`); return; }
  const G = Gmail, done = gmailDone(), q = ls.get("kd-gmail-q") || GMAIL_Q;
  const body = `<div class="form" id="gmailPanel">
    ${!G.valid() ? `<p style="margin:0">Bankaların e-postayla gönderdiği ekstreleri (PDF, Excel) Gmail'den doğrudan okuyup içe aktarır. Uygulama e-postalarını <b>sadece okur</b>; silemez, gönderemez. Okunan dosyalar yalnızca bu cihazda işlenir.</p>
      <button class="btn primary" type="button" data-act="gmail-auth" style="justify-content:center;padding:12px">Gmail'e bağlan</button>
      <p class="small-note" style="margin:0">Google "bu uygulama doğrulanmadı" derse: <b>Gelişmiş → Kasa Defteri'ne git</b> de. Uygulama senin; bu uyarı kişisel projelerde normaldir.</p>`
    : `<label>Arama<input id="gm-q" value="${esc(q)}"></label>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" type="button" data-act="gmail-search">${G.list ? "Yeniden ara" : "E-postaları ara"}</button><button class="btn ghost small" type="button" data-act="gmail-reset-q">Varsayılan arama</button></div>
      ${G.err ? `<div class="notice warn" style="margin:0"><span>${esc(G.err)}</span></div>` : ""}
      ${G.busy ? `<p class="muted">Gmail okunuyor…</p>` : G.list ? (G.list.length ? `<div class="list">${G.list.map(m => `<div class="row" style="display:block">
        <div class="t" style="font-size:.9rem">${esc(m.subject || "(konu yok)")}</div>
        <div class="m">${esc(gmailSender(m.from))} · ${dfmt.format(m.date)}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${m.files.map(f => { const k = m.id + "|" + f.name, did = done[k];
          return `<button class="btn small ${did ? "" : "primary"}" type="button" data-gmail-msg="${esc(m.id)}" data-gmail-att="${esc(f.id)}" data-gmail-name="${esc(f.name)}">${did ? "✓ " : "⇣ "}${esc(f.name.length > 28 ? f.name.slice(0, 26) + "…" : f.name)}${did ? " · yüklendi" : ""}</button>`; }).join("")}
          ${!m.files.length && m.hasHtml ? `<button class="btn small" type="button" data-gmail-msg="${esc(m.id)}" data-gmail-att="" data-gmail-name="eposta.html">${done[m.id + "|eposta.html"] ? "✓ " : "⇣ "}E-postadaki tabloyu oku</button>` : ""}
          ${!m.files.length && !m.hasHtml ? `<span class="muted" style="font-size:.8rem">Okunabilir ek yok</span>` : ""}</div></div>`).join("")}</div>` : `<p class="muted">Bu aramayla e-posta bulunamadı. Aramayı değiştir (ör. <code>from:kuveytturk has:attachment</code>).</p>`) : ""}
      <p class="small-note" style="margin:0">Bir eke dokununca hangi hesaba ait olduğunu seçersin; aynı bankanın sonraki ekstreleri o hesaba otomatik önerilir. Daha önce eklenen hareketler tekrar eklenmez.</p>
      <label style="display:flex;gap:8px;align-items:flex-start;border:1px solid var(--line);border-radius:10px;padding:10px 12px;color:var(--ink)"><input type="checkbox" id="gm-auto" style="width:auto;margin-top:3px" ${gmailAutoOn() ? "checked" : ""}>
        <span><b>Yeni ekstreleri otomatik ekle</b><br><span class="muted" style="font-size:.84rem">Uygulama açıkken 15 dakikada bir Gmail'e bakar; daha önce bir kez hesabını seçtiğin bankaların yeni ekstrelerini kontrol etmeden ekler (tekrarlar atlanır, "Yüklenen ekstreler"den geri alınabilir).${ls.get("kd-gmail-auto-at") ? ` Son kontrol: ${tfmt.format(new Date(ls.get("kd-gmail-auto-at")))}.` : ""}</span></span></label>`}
  </div>`;
  if ($("#gmailPanel")) $("#gmailPanel").outerHTML = body; else openSheet("Gmail'den ekstre", body);
}
/* --- ekstre ↔ hesap eşleştirme (IBAN, hesap-ek no, kart son 4) --- */
const idLabel = i => i.startsWith("IBAN:") ? i.slice(5).replace(/(.{4})/g, "$1 ").trim() : i.startsWith("KART:") ? "Kart •" + i.slice(5) : i.startsWith("HESAP:") ? "Hesap " + i.slice(6) : i;
const idsFromInput = v => String(v || "").split(/[,;\n]+/).map(x => x.trim().toUpperCase().replace(/^KART\s*•?\s*/, "").replace(/^HESAP\s*/, "")).filter(Boolean).map(x => /^TR[\d\s]+$/.test(x) ? "IBAN:" + x.replace(/\s/g, "") : /^\d{4}$/.test(x) ? "KART:" + x : /^\d{5,10}\s*-\s*\d{1,3}$/.test(x) ? "HESAP:" + x.replace(/\s/g, "") : x.includes(":") ? x : null).filter(Boolean);
function accountForIds(ids) { if (!ids || !ids.length) return null; const h = S.accounts.filter(a => (a.ids || []).some(i => ids.includes(i))); return h.length === 1 ? h[0] : null; }

/* --- Gmail otomatik içe aktarma: uygulama açıkken yeni ekstreleri kendisi ekler --- */
const GAuto = { busy: false, last: 0, need: false };
const gmailAutoOn = () => ls.get("kd-gmail-auto") === "1";
/* ---------- banka SMS'leri → işlem ---------- */
// Yollar: (1) SMS'i paylaş / yapıştır, (2) SMS'leri e-postaya ileten bir uygulama + Gmail otomatik içe aktarma
const SMS_SUBJ = "KasaSMS";
function smsSplit(text) { // birden çok SMS: boş satırla ya da yeni bir "… ile biten kart…" başlangıcıyla ayrılır
  return String(text || "").split(/\n\s*\n+/).flatMap(b => b.split(/\n(?=[^\n]{0,40}\b(?:\d{4}\s*ile biten|Sayın|Sayin|Değerli|Degerli))/)).map(x => x.trim()).filter(x => x.length > 15);
}
function smsAccount(p) {
  if (p.last4) { const a = accountForIds(["KART:" + p.last4]); if (a) return a.id; }
  const cards = S.accounts.filter(isCredit); if (!p.last4 && cards.length === 1) return cards[0].id;
  const m = ls.get("kd-sms-acc:" + (p.last4 || "x")); return acc(m) ? m : "";
}
function smsItems(texts, meta = []) { // meta[i] = { at: e-posta zamanı (ms), id: e-posta kimliği } — metinde tarih yoksa e-postanın gününü kullanır, aynı metinli ayrı harcamalar birbirini silmesin
  const learned = learnedMap(), seen = new Set();
  return texts.map((text, i) => {
    const M = meta[i] || {}, p = IMP.parseSms(text, M.at ? new Date(M.at) : undefined); if (!p) return { text, bad: true };
    const key = IMP.smsKey(text + (M.id ? "|" + M.id : "")), accId = smsAccount(p);
    if (p.kind === "stmt") return { text, p, key, accId, stmt: true, sel: !!accId };
    let cat = p.pay ? "" : IMP.guessCategory(p.desc, p.type === "gelir" ? 1 : -1, learned);
    if (!p.pay && !cat.includes("|")) { const g = IMP.guessSub(p.desc); if (g && subsOf(p.type, cat).includes(g)) cat += "|" + g; }
    const near = t => Math.abs(diffDays(t.date, p.date)) <= 3 && Math.abs(t.amount - p.amount) < 0.01;
    const exact = S.txns.some(t => t.smsKey === key) || seen.has(key) || (accId && acc(accId)?.openingDate && p.date < acc(accId).openingDate); seen.add(key);
    const maybe = !exact && accId && S.txns.some(t => p.pay ? t.type === "transfer" && t.toAccountId === accId && near(t) : t.accountId === accId && t.type === p.type && near(t));
    return { text, p, key, accId, cat, dup: exact ? "var" : maybe ? "olası" : "", sel: !exact && !maybe && !!accId };
  });
}
async function smsCommit(items, silent) {
  const ops = [], accUpd = {}, newIds = {}, now = new Date().toISOString();
  const list = items.filter(x => x.sel && x.accId && acc(x.accId)).sort((x, y) => ((x.p.date || "") + (x.p.time || "")) < ((y.p.date || "") + (y.p.time || "")) ? -1 : 1); // eskiden yeniye
  for (const it of list) {
    const a = acc(it.accId), p = it.p;
    if (p.last4 && !(a.ids || []).includes("KART:" + p.last4) && !accountForIds(["KART:" + p.last4])) { const u = accUpd[a.id] = accUpd[a.id] || { ...a }; u.ids = [...new Set([...(u.ids || []), "KART:" + p.last4])]; }
    if (it.stmt) { const M = p.meta || {}; if (M.debt != null) { const u = accUpd[a.id] = accUpd[a.id] || { ...a }; Object.assign(u, { stmtDebt: M.debt, stmtDate: TODAY, dueDate: M.dueDate || dueAfter(TODAY, a) }); if (M.minPay != null) u.minPay = M.minPay; else delete u.minPay; } continue; }
    const id = uid8(), base = { date: p.date, note: p.desc + (p.time ? "" : ""), src: "sms", smsKey: it.key, smsAt: now };
    let o;
    if (p.pay && isCredit(a)) { const from = cardPayFrom(a); o = from ? { ...base, type: "transfer", accountId: from, toAccountId: a.id, amount: p.amount, category: "Transfer", note: `${accName(a)} kart ödemesi` } : { ...base, type: "gelir", accountId: a.id, amount: p.amount, category: MOVE_CAT }; }
    else { const [c, sb = ""] = (it.cat || (p.type === "gelir" ? "Diğer gelir" : "Diğer gider")).split("|"); o = { ...base, type: p.type, accountId: a.id, amount: p.amount, category: c, sub: sb, ...(p.fx ? { fx: { cur: p.fx.cur, amt: p.fx.amt, rate: Math.round(p.amount / p.fx.amt * 10000) / 10000 } } : {}), ...(p.inst > 1 && p.type === "gider" && isCredit(a) ? { inst: p.inst } : {}) }; }
    ops.push({ type: "set", col: "txns", id, data: o }); (newIds[a.id] = newIds[a.id] || []).push(id);
    // SMS'teki kullanılabilir limit: kart borcunu bankayla eşitle (bugünkü SMS'lerde)
    if (p.avail != null && +a.limit > 0 && p.date >= addDays(TODAY, -1)) { const u = accUpd[a.id] = accUpd[a.id] || { ...a }; u._avail = p.avail; u._ids = [...newIds[a.id]]; } // limit bu SMS anındaki durumdur: sonraki SMS'ler eşitlemeden sonra sayılır
  }
  for (const [aid, u] of Object.entries(accUpd)) {
    if (u._avail != null) { Object.assign(u, creditAnchor(aid, +u.limit, u._avail)); u.syncIds = [...new Set([...(u.syncIds || []), ...(u._ids || [])])]; }
    delete u._avail; delete u._ids; const { id, ...d } = u; ops.push({ type: "set", col: "accounts", id, data: clean(d) });
  }
  if (!ops.length) return 0;
  if (live()) { await batchWrite(ops); Drive.dirty(); }
  else { ops.forEach(o => { const arr = S[o.col], i = arr.findIndex(x => x.id === o.id); const v = { id: o.id, ...o.data }; if (i >= 0) arr[i] = v; else arr.push(v); }); saveDemo(); render(); }
  const n = ops.filter(o => o.col === "txns").length; if (!silent) toast(n ? `${n} işlem SMS'ten eklendi` : "Kart bilgileri güncellendi");
  return n;
}
let SMSP = null;
function smsPanel(text) {
  if (text != null) SMSP = { text, items: smsItems(smsSplit(text)) };
  if (!SMSP) SMSP = { text: "", items: [] };
  const its = SMSP.items, ok = its.filter(x => !x.bad), sel = ok.filter(x => x.sel);
  const cards = S.accounts, auto = gmailAutoOn() && ls.get("kd-sms-mail") === "1";
  const row = (x, i) => x.bad ? `<div class="row" style="opacity:.6"><div class="m">Okunamadı (işlem SMS'i değil): ${esc(x.text.slice(0, 80))}…</div></div>` :
    `<div class="row" style="grid-template-columns:auto minmax(0,1fr) auto;opacity:${x.sel ? 1 : .6}"><input type="checkbox" class="sms-sel" data-i="${i}" ${x.sel ? "checked" : ""} style="width:auto">
      <div style="min-width:0"><div class="t" style="font-size:.9rem">${x.stmt ? "📄 Ekstre bilgisi" : esc(x.p.desc)}</div>
        <div class="m">${x.stmt ? `borç ${money(x.p.meta?.debt || 0)}${x.p.meta?.minPay != null ? " · asgari " + money(x.p.meta.minPay) : ""}${x.p.meta?.dueDate ? " · son ödeme " + dshort(x.p.meta.dueDate) : ""}` : `${dshort(x.p.date)}${x.p.time ? " " + x.p.time : ""}${x.p.last4 ? " · kart •" + x.p.last4 : ""}${x.p.pay ? " · kart ödemesi (transfer)" : ""}${x.p.inst ? ` · ${x.p.inst} taksit` : ""}${x.p.fx ? ` · ${esc(fmtAsset(x.p.fx.amt, x.p.fx.cur))}` : ""}${x.p.avail != null ? ` · kalan limit ${money0(x.p.avail)}` : ""}`}${x.dup ? ` · <span style="color:var(--warn)">${x.dup === "var" ? "zaten eklendi" : "olası tekrar"}</span>` : ""}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px"><select class="sms-acc" data-i="${i}" style="padding:4px 6px;font-size:.82rem;width:auto;max-width:100%"><option value="">Hesap seç…</option>${cards.map(a => `<option value="${esc(a.id)}" ${a.id === x.accId ? "selected" : ""}>${esc(accName(a))}</option>`).join("")}</select>
        ${!x.stmt && !x.p.pay ? `<select class="sms-cat" data-i="${i}" style="padding:4px 6px;font-size:.82rem;width:auto;max-width:100%">${impCatOptions(x.p.type, x.cat)}</select>` : ""}</div></div>
      <div class="amt ${x.stmt ? "" : x.p.type === "gelir" ? "pos" : "neg"}" style="font-size:.92rem">${x.stmt ? "" : (x.p.type === "gelir" ? "+" : "−") + money(x.p.amount)}</div></div>`;
  const body = `<div class="form" id="smsPanel">
    <p class="small-note" style="margin:0">Bankadan gelen kart SMS'lerini buraya yapıştır (birden çok olabilir) ya da mesajlar uygulamasında SMS'e uzun bas → <b>Paylaş → Kasa Defteri</b>. Tutar, işyeri, tarih ve kart (son 4 hane) okunur; kalan limit yazıyorsa kart borcu da eşitlenir.</p>
    <textarea id="sms-text" rows="4" placeholder="4311 ile biten kartınızla 03.11.2026 15:20 tarihinde MIGROS işyerinden 249,89 TL harcama yapılmıştır…">${esc(SMSP.text || "")}</textarea>
    <button type="button" class="btn" data-act="sms-read">SMS'leri oku</button>
    ${its.length ? `<div class="list" style="max-height:46vh;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:0 8px">${its.map(row).join("")}</div>` : ""}
    ${ok.some(x => !x.accId) ? `<p class="small-note" style="margin:0;color:var(--warn)">Kartı tanınmayan SMS'ler için hesap seç; seçtiğin hesap o kartın son 4 hanesini öğrenir, sonrakiler otomatik gider.</p>` : ""}
    <details ${auto ? "" : "open"}><summary style="cursor:pointer;font-weight:600">${auto ? "✓ Otomatik SMS aktarımı açık" : "SMS'leri otomatik aktar (kurulum)"}</summary>
      <div class="small-note" style="display:grid;gap:6px;margin-top:6px">
        <span>Web uygulamaları SMS okuyamaz; bu yüzden telefonundaki bir otomasyon uygulaması SMS'i <b>kendi Gmail adresine</b> iletir, Kasa Defteri de Gmail'den okur.</span>
        <span><b>1.</b> Play Store'dan <b>MacroDroid</b>'i kur (ücretsiz). Yeni makro → Tetikleyici: <b>SMS alındı</b> → Gönderen: <b>KUVEYT TURK</b> (ya da "içerik içerir: biten kart").</span>
        <span><b>2.</b> Eylem: <b>E-posta gönder</b> → Alıcı: kendi Gmail adresin · Konu: <b>${SMS_SUBJ}</b> · İçerik: <b>[sms_message]</b>. Gönderim hesabı olarak Gmail'ini bağla.</span>
        <span><b>3.</b> Aşağıdaki kutuyu aç. Uygulama açıkken her 15 dakikada (ve her açılışta) "${SMS_SUBJ}" konulu e-postaları okuyup işlemleri ekler.</span>
        <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="sms-auto" style="width:auto" ${auto ? "checked" : ""}> Gmail'deki "${SMS_SUBJ}" e-postalarından otomatik ekle</label>
        ${ls.get("kd-sms-last") ? `<span>Son otomatik okuma: ${esc(tfmt.format(new Date(ls.get("kd-sms-last"))))}</span>` : ""}</div></details>
    <div class="foot"><span></span><div class="r"><button type="button" class="btn" data-close>Kapat</button><button type="button" class="btn primary" data-act="sms-commit" ${sel.length ? "" : "disabled"}>${sel.length} kaydı ekle</button></div></div></div>`;
  if ($("#smsPanel")) $("#smsPanel").outerHTML = body; else openSheet("📩 SMS'ten işlem ekle", body);
}
// Gmail'deki SMS e-postaları (MacroDroid vb. ile iletilen)
function mailText(p) {
  if (!p) return ""; if (p.mimeType === "text/plain" && p.body && p.body.data) return b64u(p.body.data, true);
  for (const x of p.parts || []) { const t = mailText(x); if (t) return t; }
  if (p.mimeType === "text/html" && p.body && p.body.data) return b64u(p.body.data, true).replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ");
  return "";
}
async function smsFromGmail() {
  if (ls.get("kd-sms-mail") !== "1") return { n: 0 };
  const done = gmailDone(), r = await Gmail.api("messages?maxResults=30&q=" + encodeURIComponent(`subject:${SMS_SUBJ} newer_than:14d`));
  const texts = [], keys = [], meta = [];
  for (const m0 of r.messages || []) {
    const k = "sms|" + m0.id; if (done[k]) continue;
    const m = await Gmail.api("messages/" + m0.id + "?format=full"), parts = smsSplit(mailText(m.payload) || m.snippet || "");
    texts.push(...parts); parts.forEach(() => meta.push({ at: +m.internalDate || 0, id: m0.id })); keys.push(k);
  }
  let n = 0, miss = 0;
  if (texts.length) { const its = smsItems(texts, meta).filter(x => !x.bad); miss = its.filter(x => !x.accId && !x.dup).length; n = await smsCommit(its, true); }
  keys.forEach(k => { done[k] = Date.now(); }); ls.set("kd-gmail-done", JSON.stringify(done)); ls.set("kd-sms-last", new Date().toISOString());
  return { n, miss };
}
async function gmailAutoImport(force) {
  if (!live() || !gmailAutoOn() || GAuto.busy || !navigator.onLine) return;
  Gmail.load(); if (!Gmail.valid()) { if (!GAuto.need) { GAuto.need = true; renderChips(); } return; }
  if (!force && Date.now() - GAuto.last < 15 * 60e3) return;
  if (imp || ($("#sheetRoot") && $("#sheetRoot").innerHTML.trim())) return; // kullanıcı bir iş yaparken araya girme
  GAuto.busy = true; GAuto.last = Date.now(); GAuto.need = false; renderChips();
  let accs = {}; try { accs = JSON.parse(ls.get("kd-gmail-acc") || "{}"); } catch (e) { }
  const report = [];
  try {
    const q = (ls.get("kd-gmail-q") || GMAIL_Q).replace(/\s*newer_than:\S+/g, "") + " newer_than:21d";
    const r = await Gmail.api("messages?maxResults=15&q=" + encodeURIComponent(q));
    for (const m0 of r.messages || []) {
      const m = await Gmail.api("messages/" + m0.id + "?format=full"), from = ((m.payload.headers || []).find(h => h.name.toLowerCase() === "from") || {}).value || "";
      for (const f of Gmail.parts(m.payload).filter(f => /\.(pdf|xlsx?|csv)$/i.test(f.name))) {
        const key = m.id + "|" + f.name, done = gmailDone(); if (done[key]) continue;
        const patAcc = accs[gmailPat(from, f.name)], knownSender = Object.keys(accs).some(k => k.split("|")[0] === gmailSender(from));
        if (!acc(patAcc) && !knownSender) continue; // bu bankadan hiç ekstre yüklenmemiş
        let accId = null;
        try {
          const a = await Gmail.api(`messages/${m.id}/attachments/${f.id}`), file = new File([b64u(a.data)], f.name), rows = await IMP.fileToRows(file);
          const ids = [...new Set([...(rows.ids || []), ...IMP.statementIds("", f.name)])], byId = accountForIds(ids);
          accId = byId ? byId.id : (!ids.length && acc(patAcc) ? patAcc : null); // kimlik varsa sadece kimlikle eşleşen hesaba
          if (!accId) { report.push({ accId: null, err: `tanınmayan hesap (${ids.map(idLabel).join(", ") || f.name}), bir kez elle yükle` }); continue; }
          imp = { accountId: accId }; setupImp(rows, file); imp.gmailKey = key;
          const n = imp.items.filter(x => x.sel).length;
          if (n) await commitImport(true); else { done[key] = Date.now(); ls.set("kd-gmail-done", JSON.stringify(done)); }
          report.push({ accId, n });
        } catch (e) { report.push({ accId, err: e instanceof IMP.PdfPasswordError ? "şifreli PDF, elle yükle" : (e.message || "okunamadı") }); }
        imp = null;
      }
    }
    ls.set("kd-gmail-auto-at", new Date().toISOString());
    try { const r2 = await smsFromGmail(); if (r2.n) report.push({ sms: r2.n }); if (r2.miss) report.push({ err: `${r2.miss} SMS'in kartı tanınmadı, SMS ekranından hesap seç` }); } catch (e) { if (e.status === 401) throw e; }
  } catch (e) { if (e.status === 401) GAuto.need = true; }
  GAuto.busy = false; renderChips();
  const add = report.filter(x => x.n), bad = report.filter(x => x.err), sm = report.filter(x => x.sms);
  if (add.length || sm.length) toast("Gmail'den eklendi: " + [...add.map(x => `${accName(acc(x.accId))} ${x.n} hareket`), ...sm.map(x => `${x.sms} kart işlemi (SMS)`)].join(" · "));
  else if (bad.length) toast("Gmail: " + bad.map(x => `${x.accId ? accName(acc(x.accId)) + " – " : ""}${x.err}`).join(" · "));
}
async function gmailOpen(msgId, attId, name) {
  const m = (Gmail.list || []).find(x => x.id === msgId); if (!m) return;
  try {
    toast("Ek indiriliyor…");
    let file;
    if (attId) { const r = await Gmail.api(`messages/${msgId}/attachments/${attId}`); file = new File([b64u(r.data)], name); }
    else file = new File([Gmail.html(m.payload)], name, { type: "text/html" });
    const pat = gmailPat(m.from, name), accs = (() => { try { return JSON.parse(ls.get("kd-gmail-acc") || "{}"); } catch (e) { return {}; } })();
    const guess = acc(accs[pat]) ? accs[pat] : (S.accounts.find(a => gmailSender(m.from).includes(IMP.up(groupOf(a)).toLowerCase().replace(/[^a-z]/g, "").slice(0, 6))) || {}).id || ls.get("kd-imp-acc") || S.accounts[0]?.id;
    openSheet("Hangi hesabın ekstresi?", `<form class="form" id="gmAccForm" data-kind="gmacc">
      <p style="margin:0"><b>${esc(name)}</b><br><span class="muted" style="font-size:.86rem">${esc(m.subject || "")}</span></p>
      <label>Hesap<select id="gm-acc">${accOpts(guess)}</select></label>
      <div class="foot"><span></span><div class="r"><button type="button" class="btn" data-act="gmail">Geri</button><button class="btn primary" type="submit">Devam</button></div></div></form>`);
    ui.gmailPending = { file, pat, key: msgId + "|" + name };
  } catch (e) { toast(Gmail.errText(e)); }
}

/* ---------- Google Drive backup (Drive REST, drive.file) ---------- */
const Drive = {
  token: null, exp: 0, state: "off", msg: "", fileId: null, folderId: null, lastBackup: null, timer: null, busy: false, again: false,
  init() {
    try { const t = JSON.parse(ls.get("kd-drive-token") || "null"); if (t && t.uid === user.uid && t.exp > Date.now() + 60000) { this.token = t.token; this.exp = t.exp; } } catch (e) { }
    this.set(this.token ? "ok" : "need", "");
  },
  fromMeta(m) { this.fileId = m.driveFileId || null; this.folderId = m.driveFolderId || null; this.lastBackup = m.lastBackup || null; },
  takeToken(cred) {
    if (!cred || !cred.accessToken || !user) return;
    this.token = cred.accessToken; this.exp = Date.now() + 55 * 60 * 1000;
    ls.set("kd-drive-token", JSON.stringify({ uid: user.uid, token: this.token, exp: this.exp }));
    this.set("ok", "");
  },
  forget() { this.token = null; this.exp = 0; ls.del("kd-drive-token"); clearTimeout(this.timer); },
  valid() { return this.token && this.exp > Date.now() + 30000; },
  set(state, msg) { this.state = state; this.msg = msg || ""; renderChips(); if ($("#drivePanel")) drivePanel(); },
  async authorize() { // kullanıcının dokunuşuyla çağrılır
    try { const res = await fb.au.reauthenticateWithPopup(user, provider()); this.takeToken(fb.au.GoogleAuthProvider.credentialFromResult(res)); return true; }
    catch (e) { if (e && e.code !== "auth/popup-closed-by-user") toast("Drive izni alınamadı: " + (e.message || e.code)); return false; }
  },
  async api(path, opts = {}) {
    const r = await fetch("https://www.googleapis.com" + path, { ...opts, headers: { Authorization: "Bearer " + this.token, ...(opts.headers || {}) } });
    if (r.status === 401) { this.forget(); const e = new Error("Drive oturumunun süresi doldu"); e.status = 401; throw e; }
    if (!r.ok) { let m = ""; try { m = (await r.json()).error.message; } catch (_) { } const e = new Error(m || ("Drive hatası " + r.status)); e.status = r.status; throw e; }
    return r.status === 204 ? null : r;
  },
  errText(e) {
    if (e && e.status === 401) return "Drive izninin süresi doldu. Yenilemek için dokun.";
    if (e && e.status === 403) return "Drive erişimi reddedildi. Google Cloud'da Drive API açık mı kontrol et.";
    if (!navigator.onLine) return "İnternet yok. Bağlanınca yedeklenecek.";
    return "Drive yedeği alınamadı: " + ((e && e.message) || "bilinmeyen hata");
  },
  async ensureFolder() {
    if (this.folderId) {
      try { const r = await this.api(`/drive/v3/files/${this.folderId}?fields=id,trashed`); const j = await r.json(); if (!j.trashed) return this.folderId; } catch (e) { if (e.status === 401) throw e; }
    }
    const q = encodeURIComponent(`name='${DRIVE_FOLDER}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
    const l = await (await this.api(`/drive/v3/files?q=${q}&fields=files(id)&spaces=drive`)).json();
    if (l.files && l.files[0]) { this.folderId = l.files[0].id; return this.folderId; }
    const c = await (await this.api("/drive/v3/files?fields=id", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: DRIVE_FOLDER, mimeType: "application/vnd.google-apps.folder" }) })).json();
    this.folderId = c.id; return c.id;
  },
  async upload(json) {
    if (this.fileId) {
      try { await this.api(`/upload/drive/v3/files/${this.fileId}?uploadType=media&fields=id`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: json }); return this.fileId; }
      catch (e) { if (e.status !== 404) throw e; this.fileId = null; }
    }
    const folder = await this.ensureFolder();
    const boundary = "kd" + uid8();
    const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: DRIVE_FILE, parents: [folder], mimeType: "application/json" })}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${json}\r\n--${boundary}--`;
    const c = await (await this.api("/upload/drive/v3/files?uploadType=multipart&fields=id", { method: "POST", headers: { "Content-Type": "multipart/related; boundary=" + boundary }, body })).json();
    this.fileId = c.id; return c.id;
  },
  dirty() {
    if (!live()) return;
    clearTimeout(this.timer);
    if (!this.valid()) { this.set("need", ""); return; }
    this.set("busy", "Değişiklik bekleniyor");
    this.timer = setTimeout(() => this.save(), 5000);
  },
  async save(manual) {
    if (!live()) return;
    if (!this.valid()) { this.set("need", ""); if (manual && await this.authorize()) return this.save(); return; }
    if (this.busy) { this.again = true; return; }
    this.busy = true; this.set("busy", "Drive'a kaydediliyor");
    try {
      const snap = snapshotData();
      const id = await this.upload(JSON.stringify(snap));
      this.lastBackup = snap.savedAt;
      fb.fs.setDoc(metaRef(), { driveFileId: id, driveFolderId: this.folderId, lastBackup: snap.savedAt }, { merge: true }).catch(() => { });
      this.set("ok", "");
      if (manual) toast("Drive'a kaydedildi");
    } catch (e) { this.set(e.status === 401 ? "need" : "err", this.errText(e)); }
    this.busy = false;
    if (this.again) { this.again = false; this.dirty(); }
  },
  async download() {
    if (!this.valid() && !(await this.authorize())) return null;
    let id = this.fileId;
    if (!id) {
      const q = encodeURIComponent(`name='${DRIVE_FILE}' and trashed=false`);
      const l = await (await this.api(`/drive/v3/files?q=${q}&orderBy=modifiedTime desc&fields=files(id)&spaces=drive`)).json();
      id = l.files && l.files[0] && l.files[0].id;
    }
    if (!id) return null;
    return await (await this.api(`/drive/v3/files/${id}?alt=media`)).json();
  }
};

/* ---------- render ---------- */
const TABS = [["ozet", "Özet"], ["islemler", "İşlemler"], ["giderler", "Giderler"], ["vadeler", "Vadeler"], ["hesaplar", "Hesaplar"], ["cariler", "Cariler"], ["raporlar", "Raporlar"]];
const TAB_ICON = { ozet: "🏠", islemler: "↕️", giderler: "🧾", vadeler: "⏰", hesaplar: "🏦", cariler: "👥", raporlar: "📊" };
// mobil görünüm: telefonda (≤640 px) ya da dokunmatik tablette otomatik; elle açılıp kapatılabilir (kd-mobile: "1" açık, "0" kapalı)
function applyMobile() {
  const pref = ls.get("kd-mobile"), auto = innerWidth <= 640 || (matchMedia("(pointer:coarse)").matches && innerWidth <= 1400);
  const H = document.documentElement; H.classList.toggle("mobile", pref === "1" || (pref !== "0" && auto));
  H.classList.toggle("standalone", matchMedia("(display-mode: standalone)").matches || navigator.standalone === true);
  // yazı boyutu (zoom): kayıtlı seçim ya da ekrana göre varsayılan (tablette büyük)
  const zs = { normal: 1, buyuk: 1.18, cokbuyuk: 1.36 }, z = zs[ls.get("kd-zoom")] || (innerWidth >= 700 ? 1.36 : 1.08);
  H.style.setProperty("--z", String(z));
  // geniş ekran (yatay tablet, bilgisayar): solda hesap listesi
  const side = ls.get("kd-side") !== "0" && innerWidth / (H.classList.contains("mobile") ? z : 1) >= 720;
  if (H.classList.contains("wide") !== side) { H.classList.toggle("wide", side); if (typeof render === "function" && !$("#appRoot").hidden) render(); }
  sideFit();
}
// kenar çubuğu yüksekliği: başlık ile alt sekmeler arasına sığsın
function sideFit() {
  const H = document.documentElement, z = H.classList.contains("mobile") ? +H.style.getPropertyValue("--z") || 1 : 1, hd = document.querySelector("header.top");
  const tabs = H.classList.contains("mobile") ? 72 : 0, hh = hd ? hd.offsetHeight : 0;
  H.style.setProperty("--side-top", hh + 12 + "px"); H.style.setProperty("--side-h", Math.max(200, innerHeight / z - hh - tabs - 24) + "px");
}
// Sol menü: seçili ana menünün ara menüleri (bölümler, filtreler, hesaplar…)
const SEC = {}; // sekme → seçili bölüm ("" = tümü)
function secLabel(el) {
  const g = el.querySelector("[data-toggle-group]"); if (g) return g.dataset.toggleGroup;
  const h = el.querySelector("h2,h3"); if (h) return h.textContent.trim();
  return el.classList.contains("g-kpi") ? "Genel durum" : "";
}
function renderSide() {
  const el = $("#side"); if (!el) return;
  if (!document.documentElement.classList.contains("wide") || mode === "loading" || mode === "empty") { el.innerHTML = ""; return; }
  const T = ui.tab, it = (t, attr, on, sub, cls) => `<button type="button" class="side-it${on ? " on" : ""}${cls ? " " + cls : ""}" ${attr}><span class="n">${t}</span>${sub != null ? `<span class="num${String(sub).startsWith("-") ? " neg" : ""}">${esc(sub)}</span>` : ""}</button>`;
  const hd = t => `<div class="side-g"><span>${t}</span></div>`;
  // bölümler: görünümdeki her ana blok bir ara menü
  const secs = [...$("#view").children].map(x => ({ x, k: secLabel(x) })).filter(o => o.k);
  const cur = SEC[T] && secs.some(o => o.k === SEC[T]) ? SEC[T] : "";
  const inDetail = T === "hesaplar" && ui.accView && acc(ui.accView);
  if (!inDetail) secs.forEach(o => { o.x.hidden = !!cur && o.k !== cur; });
  let h = `<div class="side-h">${esc((TABS.find(x => x[0] === T) || [, ""])[1])}</div>`;
  const secItems = () => secs.length > 1 ? it("Tümü", `data-side-sec=""`, !cur && !inDetail) + secs.map(o => it(esc(o.k.replace(/^[⭐🔔]\s*/u, "")), `data-side-sec="${esc(o.k)}"`, cur === o.k && !inDetail)).join("") : "";
  if (T === "hesaplar") {
    h += it("🏦 Genel bakış", `data-side-sec=""`, !cur && !inDetail, money0(totalCash()));
    const favs = S.accounts.filter(a => a.fav), cards = S.accounts.filter(isCredit);
    const ai = (a, full) => it(`${full && groupOf(a) !== a.name ? `<small>${esc(groupOf(a))}</small>` : ""}${isCredit(a) ? "💳 " : ""}${esc(a.name)}`, `data-open-account="${esc(a.id)}"`, inDetail && ui.accView === a.id, fmtAsset(balanceOf(a), accAsset(a)));
    if (favs.length) h += hd("⭐ Favoriler") + favs.map(a => ai(a, true)).join("");
    if (cards.length) h += hd("💳 Kredi kartları") + cards.map(a => ai(a, true)).join("");
    for (const g of accountGroups()) h += `<button type="button" class="side-g click${cur === g.name && !inDetail ? " on" : ""}" data-side-sec="${esc(g.name)}"><span>${esc(g.name)}</span><span class="num${g.total < 0 ? " neg" : ""}">${money0(g.total)}</span></button>` + g.list.map(a => ai(a)).join("");
    h += it("+ Hesap ekle", `data-act="new-account"`, false, null, "add");
  } else if (T === "islemler") {
    h += [["", "Tüm işlemler"], ["gelir", "Gelirler"], ["gider", "Giderler"], ["transfer", "Transferler"]].map(([k, l]) => it(l, `data-side-ftype="${k}"`, (ui.ftype || "") === k, String(S.txns.filter(t => !k || t.type === k).length))).join("");
    h += hd("Hesaba göre") + it("Tüm hesaplar", `data-side-facc=""`, !ui.facc);
    for (const g of accountGroups()) h += `<button type="button" class="side-g click${ui.facc === "g:" + g.name ? " on" : ""}" data-side-facc="g:${esc(g.name)}"><span>${esc(g.name)}</span></button>` + g.list.map(a => it(`${isCredit(a) ? "💳 " : ""}${esc(a.name)}`, `data-side-facc="${esc(a.id)}"`, ui.facc === a.id)).join("");
  } else if (T === "vadeler") {
    h += it("Bekleyen", `data-pv="bekliyor"`, ui.planView !== "tamam", String(pending().length)) + it("Tamamlanan", `data-pv="tamam"`, ui.planView === "tamam");
    if (secs.length > 1) h += hd("Bölümler") + secItems();
  } else if (T === "cariler") {
    h += it("Tüm cariler", `data-side-sec=""`, true, String(S.contacts.length));
    if (S.contacts.length) h += hd("Cariler") + S.contacts.slice().sort((a, b) => a.name.localeCompare(b.name, "tr")).map(c => { const n = cariStats(c).net; return it(esc(c.name), `data-show-contact="${esc(c.id)}"`, false, n ? (n < 0 ? "-" : "") + money0(Math.abs(n)) : null); }).join("");
    h += it("+ Cari ekle", `data-act="new-contact"`, false, null, "add");
  } else if (T === "giderler") {
    h += it("Tümü", `data-side-sec=""`, true);
    const bl = billsArr(); if (bl.length) h += hd("Sabit giderler") + bl.map(b => it(`${billIcon(b.name)} ${esc(b.name)}`, `data-bill-edit="${esc(b.id)}"`, false)).join("");
    const cards = S.accounts.filter(x => isCredit(x) && (limitInfo(x) || balanceOf(x) < -0.005)); if (cards.length) h += hd("💳 Kart ödemeleri") + cards.map(a => it(esc(accName(a)), `data-card-pay="${esc(a.id)}"`, false, money0(-balanceOf(a)))).join("");
    h += it("+ Gider ekle", `data-act="bill-new"`, false, null, "add");
  } else h += secItems();
  const st = el.scrollTop; el.innerHTML = h; el.scrollTop = st;
}
const ZOOMS = [["normal", "Normal"], ["buyuk", "Büyük"], ["cokbuyuk", "Çok büyük"]];
const zoomKey = () => ls.get("kd-zoom") || (innerWidth >= 700 ? "cokbuyuk" : "normal");
const isMobileView = () => document.documentElement.classList.contains("mobile");
applyMobile(); addEventListener("resize", applyMobile);
function showApp() { $("#loginRoot").hidden = true; $("#appRoot").hidden = false; render(); }
const GLOGO = `<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.3 0-9.7-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>`;
function renderLogin(err) {
  $("#appRoot").hidden = true; const r = $("#loginRoot"); r.hidden = false;
  r.innerHTML = `<div class="wrap login"><div class="login-card">
    <h1><span class="mark">₺</span>Kasa Defteri</h1>
    <p>Gelir, gider, banka hesapları, cariler ve vadeler tek yerde. Tüm cihazlarında anında güncel.</p>
    <ul class="feat"><li>Kayıtların yalnızca sana görünür</li><li>İnternet yokken de çalışır, bağlanınca eşitlenir</li><li>Google Drive'ına otomatik yedeklenir</li></ul>
    ${err ? `<p class="neg" style="font-size:.9rem">${esc(err)}</p>` : ""}
    <button class="gbtn" type="button" data-act="signin" ${mode === "loading" ? "disabled" : ""}>${GLOGO}Google ile giriş yap</button>
    <p class="small-note">Girişte Google, uygulamanın yalnızca kendi oluşturduğu Drive dosyalarına erişmesi için izin ister.</p>
  </div></div>`;
}
// Gizlilik modu (göz): veriler silinmez, sadece ekranda boş bir defter gösterilir
const EYE_ON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_OFF = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 19c-7 0-11-7-11-7a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 7 11 7a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;
let HIDING = false;
// paylaşılan SMS (Android: SMS'e uzun bas → Paylaş → Kasa Defteri) ya da kısayol
let PENDING_SMS = (() => { const q = new URLSearchParams(location.search), t = [q.get("smst"), q.get("sms"), q.get("smsu")].filter(Boolean).join("\n").trim(); return t || (q.get("act") === "sms" ? "" : null); })();
function render() {
  const pb = $("#privBtn"); if (pb) { pb.innerHTML = ui.priv ? EYE_OFF : EYE_ON; pb.setAttribute("aria-pressed", String(!!ui.priv)); pb.title = ui.priv ? "Verileri göster" : "Verileri gizle"; pb.setAttribute("aria-label", pb.title); }
  if (!ui.priv) return render0();
  const real = S; S = emptyState(); HIDING = true;
  try { render0(); } finally { S = real; HIDING = false; }
}
function render0() {
  if ($("#appRoot").hidden) return;
  TODAY = iso(new Date());
  const overdue = pending().filter(p => p.due < TODAY).length;
  $("#tabs").innerHTML = TABS.map(([k, l]) => `<button class="tab" role="tab" aria-selected="${ui.tab === k}" data-tab="${k}"><span class="ti" aria-hidden="true">${TAB_ICON[k]}</span>${l}${k === "vadeler" && overdue ? `<span class="cnt">${overdue}</span>` : ""}${k === "giderler" && billLateN() ? `<span class="cnt">${billLateN()}</span>` : ""}</button>`).join("");
  const np = totalCash() + recv() - pay();
  const npEl = $("#netpos"); npEl.textContent = mode === "loading" ? "—" : money(np); npEl.className = "num " + (np < 0 ? "neg" : "");
  renderNotice(); renderChips();
  const v = $("#view");
  if (mode === "loading") { v.innerHTML = `<section class="panel empty"><h3>Defterin yükleniyor</h3><p>Kayıtların getiriliyor…</p></section>`; return; }
  if (mode === "empty") { v.innerHTML = emptyView(); return; }
  v.innerHTML = ({ ozet: viewOzet, islemler: viewIslemler, giderler: viewGiderler, vadeler: viewVadeler, hesaplar: viewHesaplar, cariler: viewCariler, raporlar: viewRaporlar }[ui.tab] || viewOzet)();
  const qi = $("#fq"); if (qi && ui._focusQ) { qi.focus(); qi.setSelectionRange(qi.value.length, qi.value.length); ui._focusQ = false; }
  if (live()) { clearTimeout(render._rt); render._rt = setTimeout(syncReminders, 3000); }
  if (PENDING_SMS != null && (mode === "live" || mode === "demo")) { const t = PENDING_SMS; PENDING_SMS = null; try { history.replaceState(null, "", location.pathname); } catch (e) { } setTimeout(() => smsPanel(t), 300); }
  renderSide(); asRender();
  const aq = $("#accq"); if (aq && ui._focusAq) { aq.focus(); aq.setSelectionRange(aq.value.length, aq.value.length); ui._focusAq = false; }
}
function renderNotice() {
  const b = $("#noticeBox"); let h = "";
  if (mode === "demo") h = `<div class="notice warn"><span><b>Deneme modu.</b> Firebase henüz ayarlanmadı; kayıtlar yalnızca bu cihazda tutuluyor. Kurulum için README'deki adımları izle.</span></div>`;
  else if (mode === "live" && meta.sample) h = `<div class="notice"><span><b>Örnek veriler yüklü.</b> Kendi kayıtlarına geçmek için örnekleri temizle.</span><span id="wipeSlot"><button class="btn small" data-act="wipe">Tümünü temizle</button></span></div>`;
  if (installEvt) h += `<div class="notice"><span><b>Kasa Defteri'ni telefonuna yükle.</b> Ana ekrandan tek dokunuşla, tam ekran açılır.</span><button class="btn small primary" data-act="install">Yükle</button></div>`;
  b.innerHTML = h;
}
function renderChips() {
  const el = $("#chips"); if (!el) return;
  let h = "";
  if (!navigator.onLine) h += `<span class="chip"><span class="dot busy"></span>Çevrimdışı</span>`;
  else if (live()) h += `<span class="chip" title="Aynı Google hesabıyla girdiğin tüm cihazlarda değişiklikler anında görünür"><span class="dot ok live"></span>Canlı senkron</span>`;
  if (live()) {
    const s = Drive.state, ageH = Drive.lastBackup ? (Date.now() - new Date(Drive.lastBackup)) / 3600e3 : 999;
    const cls = s === "ok" ? "ok" : s === "busy" ? "busy" : s === "err" ? "err" : s === "need" ? (ageH < 24 ? "ok" : "busy") : "";
    const t = s === "busy" ? "Drive · kaydediliyor" : s === "err" ? "Drive · sorun var" : Drive.lastBackup ? `Drive · ${ageH < 24 ? "yedek " + tfmt.format(new Date(Drive.lastBackup)) : "yedek eski"}` : s === "need" ? "Drive · yedekle" : "Drive · hazır";
    h += `<button class="chip" type="button" data-act="drive"><span class="dot ${cls}"></span>${t}</button>`;
  }
  if (live() && gmailAutoOn()) h += `<button class="chip" type="button" data-act="${GAuto.need ? "gmail-reauth" : "gmail"}"><span class="dot ${GAuto.busy ? "busy" : GAuto.need ? "err" : "ok"}"></span>${GAuto.busy ? "Gmail · kontrol ediliyor" : GAuto.need ? "Gmail · bağlan" : "Gmail · otomatik"}</button>`;
  if (usesForeign()) { const src = Object.keys(RATES.auto).length ? (RATES.failed ? "err" : "ok") : "busy"; h += `<button class="chip" type="button" data-act="rates"><span class="dot ${src}"></span>Kurlar${RATES.date ? " · " + esc(String(RATES.date).slice(11, 16)) : ""}</button>`; }
  if (user) h += `<button class="chip acc-chip" type="button" data-act="account">${user.photoURL ? `<img src="${esc(user.photoURL)}" alt="" referrerpolicy="no-referrer">` : ""}${esc(user.displayName || user.email || "Hesabım")}</button>`;
  else if (mode === "demo") h += `<button class="chip" type="button" data-act="account">Deneme modu</button>`;
  el.innerHTML = h;
}
function emptyView() {
  return `<section class="panel empty"><h3>Defterin boş</h3>
  <p>Gelir, gider, banka hesapları, cariler ve vadeli ödemeler burada toplanır. Kayıtların yalnızca sana görünür.</p>
  <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:14px">
  <button class="btn primary" data-act="new-account">İlk banka hesabını ekle</button>
  <button class="btn" data-act="new-cash">Nakit / kasa ekle</button>
  <button class="btn" data-act="import">Yedek dosyasından yükle</button>
  <button class="btn" data-act="drive-restore">Drive'dan geri yükle</button>
  <button class="btn" data-act="seed">Örnek verilerle dene</button></div>
  <p class="small-note" style="margin-top:14px">Claude'daki Kasa Defteri'nden geçiyorsan: Drive'ındaki <b>Kasa Defteri</b> klasöründen <b>kasa-defteri-veri.json</b> dosyasını indir, sonra "Yedek dosyasından yükle"yi seç.</p></section>`;
}

/* --- Özet --- */
function viewOzet() {
  const cash = totalCash(), r = recv(), p = pay();
  const pr = projection(60), d30 = pr[30].bal, min = pr.reduce((m, x) => x.bal < m.bal ? x : m, pr[0]);
  const overdue = pending().filter(x => x.due < TODAY);
  const kpi = (l, v, s, cls = "") => `<div class="panel kpi ${cls}"><div class="lbl">${l}</div><div class="val">${v}</div><div class="sub">${s}</div></div>`;
  const up = pending().filter(x => x.due <= addDays(TODAY, 14)).sort((a, b) => a.due < b.due ? -1 : 1);
  return `${dataCheckNotice()}${remindersPanel()}${notifPanel(true)}<section class="grid g-kpi">
    ${kpi("Nakit ve banka", money(cash), S.accounts.some(isCash) ? `Nakit ${money0(cashTotal())} · Banka ${money0(cash - cashTotal())}` : `${S.accounts.length} hesap`, "hl")}
    ${kpi("Alacaklar", `<span class="pos">${money(r)}</span>`, `${pending().filter(x => x.dir === "tahsilat").length} bekleyen tahsilat`)}
    ${kpi("Borçlar", `<span class="neg">${money(p)}</span>`, `${pending().filter(x => x.dir === "ödeme").length} bekleyen ödeme`)}
    ${kpi("30 gün sonra", `<span class="${d30 < 0 ? "neg" : ""}">${money(d30)}</span>`, `Bugüne göre ${signed(d30 - cash)}`)}
  </section>
  ${creditCardsPanel()}
  ${spendingAnalysis()}
  <section class="grid g-2">
    <div class="panel"><div class="ph"><div><h2>Nakit akışı tahmini</h2><p>Bugünkü bakiye + bekleyen vadeler, 60 gün</p></div>
      <span class="pill ${min.bal < 0 ? "neg" : min.bal < cash * 0.25 ? "warn" : "pos"}">En düşük ${money0(min.bal)} · ${dshort(min.day)}</span></div>
      ${projChart(pr)}
      ${min.bal < 0 ? `<p class="neg" style="margin:10px 0 0;font-size:.88rem"><b>Dikkat:</b> ${dshort(min.day)} civarında bakiye eksiye düşüyor. Tahsilatları öne çekmeyi veya bir ödemeyi ertelemeyi düşün.</p>` : ""}
    </div>
    <div class="panel"><div class="ph"><div><h2>Yaklaşan vadeler</h2><p>${overdue.length ? `${overdue.length} gecikmiş, ` : ""}önümüzdeki 14 gün</p></div>
      <button class="btn small" data-tab="vadeler">Tümü</button></div>
      <div class="list">${up.length ? up.slice(0, 7).map(planRow).join("") : `<p class="muted">Önümüzdeki 14 günde vade yok.</p>`}</div></div>
  </section>
  <section class="grid g-2">
    <div class="panel"><div class="ph"><div><h2>Son 6 ay</h2><p>Aylık gelir ve gider (transferler hariç)</p></div>
      <div class="legend"><span><i style="background:var(--pos)"></i>Gelir</span><span><i style="background:var(--neg)"></i>Gider</span></div></div>
      ${monthChart()}</div>
    <div class="panel"><div class="ph"><h2>Hesaplar</h2><button class="btn small" data-act="new-account">+ Hesap</button></div>
      <div class="list">${accountGroups().filter(g => !g.allHide).map(g => `<div class="dhead" style="padding-top:8px"><span>${esc(g.name)}${g.allEx ? ` <span class="pill">toplam dışı</span>` : ""}</span><span class="num ${g.total < 0 ? "neg" : ""} ${g.allEx ? "muted" : ""}">${money(g.total)}</span></div>` + g.list.filter(a => !a.hide).map(a => `<div class="row click" data-open-account="${esc(a.id)}" style="padding-left:12px"><div><div class="t">${a.fav ? "⭐ " : ""}${esc(a.name)}</div><div class="m">${esc(kindLabel(a.kind))}${accAsset(a) !== "TRY" ? " · " + fmtAsset(balanceOf(a), accAsset(a)) : ""}${limitInfo(a) ? ` · <span style="color:${limitInfo(a).col}">kalan limit ${money0(limitInfo(a).avail)}</span>` : ""}</div></div><div class="amt ${valueTRY(a) < 0 ? "neg" : ""} ${a.excl ? "muted" : ""}">${money(valueTRY(a))}</div></div>`).join("")).join("") || `<p class="muted">Henüz hesap yok.</p>`}
        ${S.accounts.some(a => a.hide) ? `<p class="small-note" style="margin:8px 0 0">${S.accounts.filter(a => a.hide).length} hesap gizli · göstermek için <button class="btn ghost small" data-tab="hesaplar" style="padding:0;display:inline">Hesaplar</button>'dan hesaba dokun.</p>` : ""}</div></div>
  </section>`;
}
function planRow(p) {
  const c = con(p.contactId), late = p.status !== "tamam" && p.due < TODAY, dd = diffDays(TODAY, p.due);
  const when = p.status === "tamam" ? `Tamamlandı ${p.doneDate ? dshort(p.doneDate) : ""}` : late ? `${-dd} gün gecikti` : dd === 0 ? "Bugün" : `${dd} gün sonra · ${dshort(p.due)}`;
  return `<div class="row"><div class="click" data-edit-plan="${esc(p.id)}" style="cursor:pointer;min-width:0">
    <div class="t"><span class="pill ${p.dir === "tahsilat" ? "pos" : "neg"}">${p.dir === "tahsilat" ? "Tahsilat" : "Ödeme"}</span> ${esc(c ? c.name : (p.note || p.category))}</div>
    <div class="m">${late ? `<span class="neg">${when}</span>` : when} · ${esc(catLabel(p))}${p.repeat === "aylık" ? " · her ay" : ""}${p.status !== "tamam" ? ` · 🔔 ${remindTxt(p.remind ?? 3)}` : ""}</div></div>
    <div class="act"><span class="amt ${p.dir === "tahsilat" ? "pos" : "neg"}">${p.dir === "tahsilat" ? "+" : "−"}${money(p.amount)}</span>
    ${p.status !== "tamam" ? `<button class="btn small" data-complete="${esc(p.id)}">${p.dir === "tahsilat" ? "Tahsil et" : "Öde"}</button>` : ""}</div></div>`;
}
function niceStep(x) { const p = Math.pow(10, Math.floor(Math.log10(x || 1))); const f = x / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; }
function projChart(pr) {
  const W = 640, H = 230, L = 58, R = 12, T = 14, B = 28;
  const vals = pr.map(x => x.bal), lo = Math.min(0, ...vals), hi = Math.max(...vals, 1);
  const step = niceStep((hi - lo || 1) / 4), y0 = Math.floor(lo / step) * step, y1 = Math.ceil(hi / step) * step;
  const X = i => L + i * (W - L - R) / (pr.length - 1), Y = v => T + (y1 - v) * (H - T - B) / (y1 - y0 || 1);
  let g = ""; for (let v = y0; v <= y1 + 1e-6; v += step) g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)" stroke-width="${v === 0 ? 1.5 : 1}" ${v === 0 ? "" : 'stroke-dasharray="2 4"'}/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end">${cf.format(v)}</text>`;
  let xl = ""; [0, 15, 30, 45, 60].forEach(i => { if (pr[i]) xl += `<text x="${X(i)}" y="${H - 8}" text-anchor="${i === 0 ? "start" : i === 60 ? "end" : "middle"}">${i === 0 ? "Bugün" : dshort(pr[i].day)}</text>`; });
  let sp = `M${X(0)} ${Y(pr[0].bal)}`; for (let i = 1; i < pr.length; i++) sp += ` H${X(i)} V${Y(pr[i].bal)}`;
  const area = sp + ` V${Y(Math.max(y0, 0))} H${X(0)} Z`;
  const min = pr.reduce((m, x, i) => x.bal < m.v ? { v: x.bal, i } : m, { v: Infinity, i: 0 }), last = pr[pr.length - 1];
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="60 günlük nakit tahmini">${g}${xl}
    <path d="${area}" fill="var(--accent)" fill-opacity=".10"/>
    <path d="${sp}" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linejoin="round"/>
    <circle cx="${X(min.i)}" cy="${Y(min.v)}" r="4.5" fill="${min.v < 0 ? "var(--neg)" : "var(--surface)"}" stroke="${min.v < 0 ? "var(--neg)" : "var(--accent)"}" stroke-width="2"/>
    <circle cx="${X(pr.length - 1)}" cy="${Y(last.bal)}" r="4.5" fill="var(--accent)"/></svg>`;
}
const monthKey = s => s.slice(0, 7);
function lastMonths(n) { const out = [], d = pd(TODAY); for (let i = n - 1; i >= 0; i--) out.push(iso(new Date(d.getFullYear(), d.getMonth() - i, 1)).slice(0, 7)); return out; }
function monthChart() {
  const TX = spreadTx(S.txns);
  const data = lastMonths(6).map(m => ({ m, inc: sum(TX.filter(t => t.type === "gelir" && monthKey(t.date) === m), txTRY), exp: sum(TX.filter(t => t.type === "gider" && monthKey(t.date) === m), txTRY) }));
  const W = 640, H = 220, L = 50, R = 8, T = 12, B = 28, mx = Math.max(1, ...data.map(x => Math.max(x.inc, x.exp)));
  const step = niceStep(mx / 4), top = Math.ceil(mx / step) * step, Y = v => T + (top - v) * (H - T - B) / top, bw = (W - L - R) / data.length;
  let g = ""; for (let v = 0; v <= top + 1e-6; v += step) g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)" ${v ? 'stroke-dasharray="2 4"' : ""}/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end">${cf.format(v)}</text>`;
  let b = ""; data.forEach((x, i) => {
    const cx = L + i * bw + bw / 2, w = Math.min(22, bw / 3.2);
    b += `<rect x="${cx - w - 2}" y="${Y(x.inc)}" width="${w}" height="${Y(0) - Y(x.inc)}" rx="3" fill="var(--pos)"><title>Gelir ${money(x.inc)}</title></rect>
    <rect x="${cx + 2}" y="${Y(x.exp)}" width="${w}" height="${Y(0) - Y(x.exp)}" rx="3" fill="var(--neg)"><title>Gider ${money(x.exp)}</title></rect>
    <text x="${cx}" y="${H - 8}" text-anchor="middle">${mfmt.format(pd(x.m + "-01"))}</text>`;
  });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Son 6 ay gelir ve gider">${g}${b}</svg>`;
}

/* --- İşlemler --- */
function txLabel(t) {
  if (t.type === "transfer") { const a = acc(t.accountId), b = acc(t.toAccountId); return `${a ? accName(a) : "?"} → ${b ? accName(b) : "?"}`; }
  const c = con(t.contactId); return c ? c.name : (t.note || t.category);
}
function islemRows() {
  const q = ui.q.toLocaleLowerCase("tr");
  let rows = S.txns.filter(t => (!ui.ftype || t.type === ui.ftype) && (!ui.facc || (ui.facc.startsWith("g:") ? [t.accountId, t.toAccountId].some(id => id && acc(id) && groupOf(acc(id)) === ui.facc.slice(2)) : (t.accountId === ui.facc || t.toAccountId === ui.facc))));
  if (q) rows = rows.filter(t => [catLabel(t), t.note, txLabel(t), String(t.amount)].join(" ").toLocaleLowerCase("tr").includes(q));
  rows.sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
  return rows;
}
function viewIslemler() {
  const rows = islemRows(), SEL = ui.selMode;
  if (SEL) { const ok = new Set(S.txns.map(t => t.id)); ui.sel.forEach(id => { if (!ok.has(id)) ui.sel.delete(id); }); }
  const nSel = rows.filter(t => ui.sel.has(t.id)).length;
  const inc = sum(rows.filter(t => t.type === "gelir" && !isMove(t)), txTRY), exp = sum(rows.filter(t => t.type === "gider" && !isMove(t)), txTRY);
  let h = "", cur = "";
  for (const t of rows.slice(0, 300)) {
    const m = monthKey(t.date);
    if (m !== cur) {
      cur = m; const net = sum(rows.filter(x => monthKey(x.date) === m), x => x.type === "gelir" ? txTRY(x) : x.type === "gider" ? -txTRY(x) : 0);
      h += `<div class="dhead"><span>${mfmtL.format(pd(m + "-01"))}</span><span class="num ${net < 0 ? "neg" : "pos"}">${signed(net)}</span></div>`;
    }
    const a = acc(t.accountId), sg = t.type === "gelir" ? 1 : t.type === "gider" ? -1 : 0;
    const on = SEL && ui.sel.has(t.id);
    h += `<div class="row click${on ? " picked" : ""}" ${SEL ? `data-sel-txn="${esc(t.id)}" role="checkbox" aria-checked="${on}"` : `data-edit-txn="${esc(t.id)}"`}>${SEL ? `<span class="selbox${on ? " on" : ""}" aria-hidden="true">${on ? "✓" : ""}</span>` : ""}<div style="flex:1;min-width:0"><div class="t">${esc(txLabel(t))}</div>
      <div class="m">${dshort(t.date)} · ${esc(catLabel(t))}${t.fx ? ` · <span class="pill acc">${esc(fmtAsset(t.fx.amt, t.fx.cur))}</span>` : ""}${instN(t) ? ` · <span class="pill acc">${instN(t)} taksit · aylık ${money0(t.amount / instN(t))}</span>` : ""}${t.type !== "transfer" && a ? " · " + esc(accName(a)) : ""}${t.note && con(t.contactId) ? " · " + esc(t.note) : ""}</div></div>
      <div class="amt ${sg > 0 ? "pos" : sg < 0 ? "neg" : "muted"}">${sg > 0 ? "+" : sg < 0 ? "−" : "⇄ "}${fmtAsset(t.amount, txAsset(t))}${t.type === "transfer" && t.toAmount != null && accAsset(acc(t.toAccountId)) !== txAsset(t) ? `<div class="muted" style="font-size:.78rem">→ ${fmtAsset(t.toAmount, accAsset(acc(t.toAccountId)))}</div>` : txAsset(t) !== "TRY" && t.type !== "transfer" ? `<div class="muted" style="font-size:.78rem">≈ ${money(txTRY(t))}</div>` : ""}</div></div>`;
  }
  return `<section class="panel"><div class="ph"><div><h2>İşlemler</h2><p>${rows.length} kayıt · <span class="pos">${money(inc)}</span> gelir · <span class="neg">${money(exp)}</span> gider</p></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-act="import-stmt">⇣ Ekstre içe aktar</button><button class="btn" data-act="sms">📩 SMS</button>${S.txns.some(t => t.importKey) ? `<button class="btn" data-act="imports">Yüklenen ekstreler</button>` : ""}${rows.length ? `<button class="btn${SEL ? " primary" : ""}" data-act="sel-mode" aria-pressed="${!!SEL}">${SEL ? "✓ Seçim açık" : "☑ Seç / sil"}</button>` : ""}<button class="btn primary" data-act="new-txn">+ İşlem</button></div></div>
    ${SEL ? `<div class="selbar"><b>${nSel} seçili</b><span class="muted" style="font-size:.85rem">${ui.q || ui.ftype || ui.facc ? "(filtreye uyan " + rows.length + " kayıttan)" : "(" + rows.length + " kayıttan)"}</span><span style="flex:1"></span>
      <button class="btn small" data-act="sel-all">Listelenen ${rows.length} kaydın tümünü seç</button>${nSel ? `<button class="btn small" data-act="sel-none">Temizle</button>` : ""}
      <button class="btn small danger" data-act="sel-del" ${nSel ? "" : "disabled"}>🗑 Seçilenleri sil${nSel ? " (" + nSel + ")" : ""}</button><button class="btn small ghost" data-act="sel-mode">Bitti</button></div>` : ""}
    ${otherTxs().length >= 3 ? `<div class="notice warn" style="margin:0 0 10px"><span><b>${otherTxs().length} işlem "Diğer" kategorisinde.</b> Ekstre açıklamalarından kategorileri yeniden tahmin edebilirim.</span><button class="btn small primary" data-act="recat">Otomatik kategorilendir</button></div>` : ""}
    <div class="filters"><input id="fq" type="search" placeholder="Ara: kategori, cari, not, tutar" value="${esc(ui.q)}" aria-label="İşlemlerde ara">
    <select id="ftype" aria-label="Tür"><option value="">Tüm türler</option>${["gelir", "gider", "transfer"].map(x => `<option value="${x}" ${ui.ftype === x ? "selected" : ""}>${x[0].toLocaleUpperCase("tr") + x.slice(1)}</option>`).join("")}</select>
    <select id="facc" aria-label="Hesap"><option value="">Tüm hesaplar</option>${accountGroups().map(g => `<optgroup label="${esc(g.name)}"><option value="g:${esc(g.name)}" ${ui.facc === "g:" + g.name ? "selected" : ""}>${esc(g.name)} · tümü</option>${g.list.map(a => `<option value="${esc(a.id)}" ${ui.facc === a.id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</optgroup>`).join("")}</select></div>
    <div class="list">${h || `<p class="muted" style="padding:14px 4px">Eşleşen işlem yok.</p>`}${rows.length > 300 ? `<p class="muted" style="padding:10px 4px;font-size:.85rem">İlk 300 kayıt gösteriliyor${SEL ? "; “tümünü seç” gizli olanları da kapsar" : ""}.</p>` : ""}</div></section>`;
}
function selDelForm() {
  const list = islemRows().filter(t => ui.sel.has(t.id)); if (!list.length) return toast("Önce işlem seç.");
  const big = list.length >= 20 || list.length === S.txns.length, all = list.length === S.txns.length;
  const inc = sum(list.filter(t => t.type === "gelir" && !isMove(t)), txTRY), exp = sum(list.filter(t => t.type === "gider" && !isMove(t)), txTRY);
  openSheet(all ? "Tüm işlemleri sil" : "Seçilen işlemleri sil", `<div class="form" id="selDel">
    <p style="margin:0"><b>${list.length} işlem</b> silinecek${all ? " (<b>tüm işlemler</b>)" : ""}: <span class="pos">${money(inc)}</span> gelir · <span class="neg">${money(exp)}</span> gider.</p>
    <p class="small-note" style="margin:0">Hesap bakiyeleri bu işlemler çıkınca yeniden hesaplanır (açılış bakiyeleri aynı kalır). Bu işlem geri alınamaz${big ? "; güvenlik için silmeden önce yedek dosyası indirilir" : ""}.</p>
    ${big ? `<label>Onaylamak için <b>SİL</b> yaz<input id="sd-confirm" autocomplete="off" placeholder="SİL"></label>` : ""}
    <div class="foot"><span></span><div class="r"><button type="button" class="btn" data-close>Vazgeç</button><button type="button" class="btn danger" data-act="sel-del-ok">🗑 ${list.length} işlemi sil</button></div></div></div>`);
}
async function selDelApply() {
  const list = islemRows().filter(t => ui.sel.has(t.id)); if (!list.length) return closeSheet();
  const big = list.length >= 20 || list.length === S.txns.length;
  if (big && ($("#sd-confirm").value || "").trim().toLocaleUpperCase("tr") !== "SİL" && ($("#sd-confirm").value || "").trim().toLocaleUpperCase("en") !== "SIL") { toast("Onay için SİL yaz."); $("#sd-confirm").focus(); return; }
  if (big) saveFile(`kasa-defteri-yedek-${TODAY}-silme-oncesi.json`, JSON.stringify(snapshotData(), null, 1), "application/json");
  const ids = new Set(list.map(t => t.id)), msg = `${list.length} işlem silindi`;
  if (live()) { const ok = await safe(() => batchWrite(list.map(t => ({ type: "delete", col: "txns", id: t.id }))), msg); if (!ok) return; Drive.dirty(); }
  else { S.txns = S.txns.filter(t => !ids.has(t.id)); saveDemo(); toast(msg); }
  ui.sel = new Set(); ui.selMode = false; closeSheet(); render();
}

/* --- Vadeler --- */
function viewVadeler() {
  const done = ui.planView === "tamam";
  const list = S.plans.filter(p => done ? p.status === "tamam" : p.status !== "tamam").sort((a, b) => done ? ((a.doneDate || "") < (b.doneDate || "") ? 1 : -1) : (a.due < b.due ? -1 : 1));
  let h = "";
  if (done) h = list.map(planRow).join("");
  else {
    const wk = addDays(TODAY, 7), mo = addDays(TODAY, 30);
    for (const [n, f] of [["Gecikmiş", p => p.due < TODAY], ["Bu hafta", p => p.due >= TODAY && p.due <= wk], ["30 gün içinde", p => p.due > wk && p.due <= mo], ["Daha sonra", p => p.due > mo]]) {
      const g = list.filter(f); if (!g.length) continue; const net = sum(g, p => p.dir === "tahsilat" ? p.amount : -p.amount);
      h += `<div class="dhead"><span>${n}</span><span class="num ${net < 0 ? "neg" : "pos"}">${signed(net)}</span></div>` + g.map(planRow).join("");
    }
  }
  return `<section class="panel"><div class="ph"><div><h2>Vadeler</h2><p>Yaklaşan ödemeler ve tahsilatlar. Tamamladığında işlem otomatik oluşur.</p></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><div class="seg" role="group" aria-label="Durum"><button data-pv="bekliyor" aria-pressed="${!done}">Bekleyen</button><button data-pv="tamam" aria-pressed="${done}">Tamamlanan</button></div>
    <button class="btn primary" data-act="new-plan">+ Vade</button></div></div>
    ${!done ? `<div class="grid g-kpi" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr));margin-bottom:6px">
      <div class="kpi" style="padding:6px 0"><div class="lbl">Bekleyen tahsilat</div><div class="val pos">${money(recv())}</div></div>
      <div class="kpi" style="padding:6px 0"><div class="lbl">Bekleyen ödeme</div><div class="val neg">${money(pay())}</div></div>
      <div class="kpi" style="padding:6px 0"><div class="lbl">Fark</div><div class="val">${signed(recv() - pay())}</div></div></div>` : ""}
    <div class="list">${h || `<p class="muted" style="padding:14px 4px">${done ? "Henüz tamamlanan vade yok." : "Bekleyen vade yok."}</p>`}</div></section>${notifPanel(false)}`;
}

/* --- Hesaplar --- */
function viewHesaplar() {
  if (ui.accView && acc(ui.accView)) return accountDetail(acc(ui.accView));
  const gs = accountGroups(), total = totalCash(), assets = sum(gs, g => g.assets), debts = sum(gs, g => g.debts);
  let collapsed = {}; try { collapsed = JSON.parse(ls.get("kd-collapsed") || "{}"); } catch (e) { }
  return `<section class="panel"><div class="ph"><div><h2>Hesaplar</h2><p>${gs.length} grup · ${S.accounts.length} hesap</p></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-act="import-stmt">⇣ Ekstre</button><button class="btn" data-act="new-transfer">⇄ Transfer</button><button class="btn" data-act="new-cash">+ Nakit</button><button class="btn" data-act="reset" title="Hesaplar kalır, işlemler silinir">↺ Sıfırla</button><button class="btn primary" data-act="new-account">+ Hesap</button></div></div>
    <div class="grid g-kpi" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">
      <div class="kpi" style="padding:4px 0"><div class="lbl">Nakit</div><div class="val">${money(cashTotal())}</div></div>
      <div class="kpi" style="padding:4px 0"><div class="lbl">Varlıklar</div><div class="val pos">${money(assets)}</div></div>
      <div class="kpi" style="padding:4px 0"><div class="lbl">Borçlar (kart, kredi)</div><div class="val neg">${money(debts)}</div></div>
      <div class="kpi" style="padding:4px 0"><div class="lbl">Net</div><div class="val ${total < 0 ? "neg" : ""}">${money(total)}</div></div>
      ${S.accounts.some(a => a.excl) ? `<div class="kpi" style="padding:4px 0"><div class="lbl">Toplam dışı (BES, yatırım…)</div><div class="val muted">${money(exclTotal())}</div><div class="sub">${S.accounts.filter(a => a.excl).length} hesap · dahil: ${money0(total + exclTotal())}</div></div>` : ""}
    </div></section>
  ${favPanel()}
  ${!S.accounts.some(isCash) ? `<button class="acard" type="button" data-act="new-cash" style="text-align:left;border-style:dashed"><b>+ Nakit hesabı ekle</b><span class="muted" style="font-size:.85rem">Cüzdan, kasa, evde duran döviz veya altın. Bankaya yatırmadığın parayı da takip et.</span></button>` : ""}
  ${gs.map(g => {
    const open = !collapsed[g.name], share = assets > 0 ? Math.round(g.assets / assets * 100) : 0;
    return `<section class="panel"><div class="ph" style="margin-bottom:${open ? 12 : 0}px">
      <button type="button" class="btn ghost" data-toggle-group="${esc(g.name)}" style="padding:0;gap:10px;min-width:0" aria-expanded="${open}">
        <span class="mark" style="width:30px;height:30px;font-size:13px;flex:none">${esc(g.name.slice(0, 1).toLocaleUpperCase("tr"))}</span>
        <span style="text-align:left;min-width:0"><b style="font-size:1.02rem">${esc(g.name)}</b><br><span class="muted" style="font-size:.8rem;font-weight:400">${g.list.length} hesap${g.assets ? ` · varlıkların %${share}'i` : ""}${g.allEx ? " · toplam dışı" : g.exN ? ` · ${g.exN} hesap toplam dışı` : ""}${g.allHide ? " · Özet'te gizli" : ""}</span></span>
        <span class="muted" aria-hidden="true">${open ? "▾" : "▸"}</span></button>
      <div style="text-align:right"><div class="num ${g.total < 0 ? "neg" : ""}" style="font-size:1.1rem;font-weight:500">${money(g.total)}</div>
        <div class="muted" style="font-size:.78rem">${g.debts ? `<span class="pos">+${money0(g.assets)}</span> · <span class="neg">−${money0(g.debts)}</span>` : "net"}</div></div></div>
      ${open ? `<div class="cards">${g.list.map(accCard).join("")}
        <button class="acard" type="button" data-new-in-group="${esc(g.name)}" style="place-content:center;text-align:center;border-style:dashed;color:var(--muted);min-height:90px">+ ${esc(g.name)} için hesap ekle</button></div>
        <div style="display:flex;justify-content:flex-end;gap:6px;flex-wrap:wrap;margin-top:8px">
          <button class="btn small ghost" data-group-excl="${esc(g.name)}">${g.allEx ? "Toplamlara dahil et" : "Toplamlara dahil etme"}</button>
          <button class="btn small ghost" data-group-hide="${esc(g.name)}">${g.allHide ? "Özet'te göster" : "Özet'te gizle"}</button>
          <button class="btn small ghost" data-rename-group="${esc(g.name)}">Grup adını değiştir</button></div>` : ""}
    </section>`;
  }).join("") || `<section class="panel"><p class="muted">Henüz hesap yok.</p></section>`}`;
}
const old0 = id => S.accounts.find(x => x.id === id);
function creditAnchor(accId, limit, avail) {
  return { syncBal: Math.round(-(limit - avail) * 100) / 100, syncDate: TODAY, syncIds: S.txns.filter(t => (t.accountId === accId || t.toAccountId === accId) && t.date === TODAY).map(t => t.id), limitSyncAt: new Date().toISOString() };
}
const isCredit = a => a && (a.kind === "kredi kartı" || a.kind === "kredi");
function limitInfo(a) {
  if (!isCredit(a) || !(+a.limit > 0)) return null;
  const used = Math.max(0, -balanceOf(a)), lim = +a.limit, avail = lim - used, pct = Math.min(1, used / lim);
  return { lim, used, avail, pct, col: pct >= 0.8 ? "var(--neg)" : pct >= 0.5 ? "var(--warn)" : "var(--pos)" };
}
const cutOn = (y, m, day) => { const d = new Date(y, m, 1); y = d.getFullYear(); m = d.getMonth(); return iso(new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate()))); };
function lastCut(day) { const t = pd(TODAY); let c = cutOn(t.getFullYear(), t.getMonth(), day); if (c > TODAY) c = cutOn(t.getFullYear(), t.getMonth() - 1, day); return c; }
function spentAnchor(accId) { return { syncSpent: null, spentDate: TODAY, spentIds: S.txns.filter(t => t.accountId === accId && t.type === "gider" && t.date === TODAY).map(t => t.id) }; }
// Banka uygulamasındaki gibi kart özeti: kullanılabilir limit, dönem içi harcamalar, önceki dönem/taksit
function cardSummary(a) {
  const L = limitInfo(a); if (!L) return null;
  const day = +a.cutDay > 0 ? Math.min(31, +a.cutDay) : 0, cut = day ? lastCut(day) : null;
  const start = cut ? addDays(cut, 1) : TODAY.slice(0, 8) + "01";
  const nextCut = cut ? (() => { const d = pd(cut); return cutOn(d.getFullYear(), d.getMonth() + 1, day); })() : null;
  const end = nextCut || (() => { const d = pd(TODAY); return iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)); })();
  const own = S.txns.filter(t => t.accountId === a.id && t.type === "gider");
  const inPer = p => p.date >= start && p.date <= end && (p.instOf || p.date <= TODAY);
  let spent, synced = false;
  if (a.syncSpent != null && a.spentDate && a.spentDate >= start) {
    const skip = new Set(a.spentIds || []); synced = true;
    const after = own.filter(t => t.date <= TODAY && (t.date > a.spentDate || (t.date === a.spentDate && !skip.has(t.id) && !t.importKey)));
    spent = +a.syncSpent + sum(spreadTx(after).filter(inPer), p => +p.amount);
  } else spent = sum(spreadTx(own).filter(inPer), p => +p.amount);
  spent = Math.round(spent * 100) / 100;
  const fut = spreadTx(own.filter(instN)).filter(p => p.date > end);
  let future = Math.round(sum(fut, p => +p.amount) * 100) / 100, futManual = false;
  if (a.futInst != null && a.futInst !== "" && (a.futInstDate || "") >= addDays(start, -3)) { future = +a.futInst; futManual = true; } // bankadan elle girilen kalan taksit toplamı
  const instAct = own.filter(t => instN(t) && addMonths(t.date, instN(t) - 1) > end).length;
  return { ...L, spent, future, futManual, instAct, prev: Math.max(0, Math.round((L.used - spent - future) * 100) / 100), start, cut, nextCut, end, synced };
}
// Asgari ödeme oranı: kartta seçilen; yoksa katılım bankalarında %100, diğerlerinde BDDK (limit 50 bin TL üstü %40, altı %20)
const KATILIM_RX = /KUVEYT|ALBARAKA|TURKIYE FINANS|TÜRKIYE FINANS|ZIRAAT KATILIM|VAKIF KATILIM|EMLAK KATILIM|HAYAT FINANS|DUNYA KATILIM|TOM KATILIM|ENPARA KATILIM/;
function minRate(a) { if (+a.minRate > 0) return +a.minRate; return KATILIM_RX.test(IMP.normText(groupOf(a) + " " + a.name)) ? 1 : (+a.limit || 0) > 50000 ? 0.4 : 0.2; }
// Ekstre borcu, asgari ödeme, son ödeme: ekstreden/elle girilen değer; yoksa kesim gününe göre tahmin
// son ödeme: kartta "son ödeme günü" girildiyse kesimden sonraki o gün, yoksa kesim + 10 gün
function dueAfter(cut, a) {
  const day = +a.dueDay; if (!(day >= 1 && day <= 31)) return addDays(cut, 10);
  const d = pd(cut); let x = cutOn(d.getFullYear(), d.getMonth(), day); if (x <= cut) x = cutOn(d.getFullYear(), d.getMonth() + 1, day); return x;
}
// kart borcu hangi hesaptan ödenir: kartta seçilen, yoksa daha önce karta para gönderilen, yoksa ilk TL hesap
const payAccs = () => S.accounts.filter(x => !isCredit(x) && accAsset(x) === "TRY" && (["banka", "nakit"].includes(x.kind || "banka") || !x.kind) && !x.excl)
  .sort((x, y) => (isCash(x) - isCash(y)) || valueTRY(y) - valueTRY(x)); // BES, borsa, vadeli gibi hesaplar listelenmez
function cardPayFrom(a) {
  if (a.payFrom && acc(a.payFrom) && !isCredit(acc(a.payFrom))) return a.payFrom;
  const c = {}; S.txns.filter(t => t.type === "transfer" && t.toAccountId === a.id && acc(t.accountId) && !isCredit(acc(t.accountId))).forEach(t => { c[t.accountId] = (c[t.accountId] || 0) + 1; });
  return Object.entries(c).sort((x, y) => y[1] - x[1])[0]?.[0] || (payAccs().find(x => !x.excl && !isCash(x)) || payAccs()[0] || {}).id || "";
}
function cardPayForm(a) {
  const C = cardSummary(a), D = C ? cardDue(a, C) : null, used = Math.max(0, -balanceOf(a));
  const opts = [D && D.rest >= 0.01 && !D.est ? ["rest", "Ekstre borcu", D.rest] : null, D && D.minRest >= 0.01 && !D.est && Math.abs(D.minRest - D.rest) >= 0.01 ? ["min", "Asgari", D.minRest] : null, used >= 0.01 ? ["all", "Tüm borç", Math.round(used * 100) / 100] : null].filter(Boolean);
  const def = opts[0] ? opts[0][2] : "", from = cardPayFrom(a), accs = payAccs();
  if (!accs.length) { toast("Ödeme için önce bir TL banka ya da nakit hesabı ekle."); return; }
  openSheet(`${accName(a)} · borç öde`, `<form class="form" id="frm" data-kind="cardpay" data-id="${esc(a.id)}">
    ${D ? `<div style="border:1px solid var(--line);border-radius:10px;padding:10px;background:var(--surface-2);font-size:.9rem;display:grid;gap:4px">
      <div style="display:flex;justify-content:space-between;gap:8px"><span>${D.est ? "Ekstre borcu (tahmini)" : "Ekstre borcu"}</span><b class="num">${D.est ? "≈ " : ""}${money(D.rest)}</b></div>
      <div style="display:flex;justify-content:space-between;gap:8px"><span>Asgari ödeme</span><b class="num">${D.est ? "≈ " : ""}${money(D.minRest)}</b></div>
      <div style="display:flex;justify-content:space-between;gap:8px"><span>Son ödeme</span><b>${D.est && !a.dueDay ? "≈ " : ""}${dshort(D.due)} · ${D.left < 0 ? `<span class="neg">${-D.left} gün gecikti</span>` : D.left === 0 ? "bugün" : D.left + " gün kaldı"}</b></div>
      <div style="display:flex;justify-content:space-between;gap:8px"><span class="muted">Toplam kart borcu</span><span class="num muted">${money(used)}</span></div></div>` : ""}
    ${opts.length ? `<div class="seg" role="group" aria-label="Ödenecek tutar">${opts.map(([k, l, v], i) => `<button type="button" data-payamt="${v}" aria-pressed="${i === 0}">${l}<br><span class="num" style="font-size:.8rem">${money0(v)}</span></button>`).join("")}</div>` : ""}
    <div class="f2"><label>Ödenecek tutar (₺)<input id="f-amount" inputmode="decimal" required value="${amtStr(def)}" placeholder="0,00"></label>
    <label>Tarih<input id="f-date" type="date" required value="${TODAY}"></label></div>
    <label>Hangi hesaptan ödenecek?<select id="f-from">${accs.map(x => `<option value="${esc(x.id)}" ${x.id === from ? "selected" : ""}>${esc(accName(x))} · ${money0(valueTRY(x))}</option>`).join("")}</select></label>
    <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="f-remember" style="width:auto" checked> Bu kartı hep bu hesaptan öde (hatırlatmada da yazar)</label>
    <p class="small-note" style="margin:0">Ödeme, seçtiğin hesaptan karta <b>transfer</b> olarak kaydedilir: hesabın bakiyesi azalır, kart borcu düşer. Gider sayılmaz (harcamaların zaten kartta kayıtlı).</p>
    <div class="foot"><span></span><div class="r"><button type="button" class="btn" data-close>Vazgeç</button><button class="btn primary">Ödemeyi kaydet</button></div></div></form>`);
}
function cardDue(a, C) {
  C = C || cardSummary(a); if (!C) return null;
  const rate = minRate(a);
  let debt, min, due, date, est = false;
  if (a.stmtDate && (!C.cut || a.stmtDate >= addDays(C.cut, -3))) { debt = +a.stmtDebt || 0; min = a.minPay != null && a.minPay !== "" ? +a.minPay : debt * rate; due = a.dueDate || dueAfter(a.stmtDate, a); date = a.stmtDate; }
  else if (C.cut) { est = true; date = C.cut; due = dueAfter(C.cut, a); debt = null; }
  else return null;
  // kesimden sonra karta yapılan ödemeler
  const paid = sum(S.txns.filter(t => t.date > date && ((t.type === "transfer" && t.toAccountId === a.id) || (t.type === "gelir" && t.accountId === a.id))), t => t.type === "transfer" ? (t.toAmount ?? t.amount) : t.amount);
  if (est) { debt = Math.max(0, C.prev + paid); min = debt * rate; }
  const rest = Math.max(0, Math.round((debt - paid) * 100) / 100), minRest = Math.max(0, Math.round((min - paid) * 100) / 100);
  return { debt, min, due, paid, rest, minRest, est, rate, left: diffDays(TODAY, due) };
}
function cardSummaryHtml(a) {
  const C = cardSummary(a); if (!C) return "";
  return `<div class="csum">
    <div class="csum-2"><div><div class="lbl">Kullanılabilir limit</div><div class="big" style="color:${C.col}">${money(C.avail)}</div></div>
      <div><div class="lbl">Dönem içi harcamalar</div><div class="big">${money(C.spent)}</div></div></div>
    <div style="height:8px;background:var(--surface-2);border-radius:4px;overflow:hidden"><div style="width:${(C.pct * 100).toFixed(1)}%;height:100%;background:${C.col}"></div></div>
    ${(() => { const D = cardDue(a, C); if (!D || D.debt < 0.01) return "";
      const done = D.rest < 0.01, late = !done && D.left < 0, col = done ? "var(--pos)" : late ? "var(--neg)" : D.left <= 3 ? "var(--warn)" : "var(--ink)";
      return `<div style="border:1px solid var(--line);border-radius:10px;padding:10px;display:grid;gap:6px;background:var(--surface-2)">
        <div class="csum-2"><div><div class="lbl">${D.est ? "Ekstre borcu (tahmini)" : "Ekstre borcu"}</div><div class="big" style="font-size:1.05rem">${D.est ? "≈ " : ""}${money(done ? D.debt : D.rest)}</div></div>
          <div><div class="lbl">${D.est ? "Asgari ödeme (tahmini)" : "Asgari ödeme"}</div><div class="big" style="font-size:1.05rem;color:${done ? "var(--pos)" : "var(--warn)"}">${D.est ? "≈ " : ""}${money(D.minRest)}</div></div></div>
        <div style="display:flex;justify-content:space-between;gap:8px;font-size:.84rem"><span class="muted">Son ödeme ${D.est ? "≈ " : ""}${dshort(D.due)}</span><b style="color:${D.est && late ? "var(--muted)" : col}">${done ? "Ödendi ✓" : late && D.est ? "tarih geçti · ekstreyi yükle" : late ? `${-D.left} gün gecikti` : D.left === 0 ? "Bugün!" : D.left + " gün kaldı"}</b></div>
        ${D.paid >= 0.01 && !done ? `<div class="muted" style="font-size:.78rem">Kesimden sonra ${money(D.paid)} ödendi</div>` : ""}
        ${D.est ? `<div class="muted" style="font-size:.74rem">Ekstre yükleyince ya da kartı düzenleyip girince kesinleşir. Asgari oran %${Math.round(D.rate * 100)}${+a.minRate ? "" : " varsayıldı (kartı düzenleyip değiştirebilirsin)"}.</div>` : ""}</div>`; })()}
    <div class="csum-rows">
      ${(() => { // toplam borç = ekstre borcu (kalan) + dönem içi + gelecek taksitler (+ fark)
        const D = cardDue(a, C), known = D && !D.est;
        const st = known ? D.rest : C.prev, fut = known && !C.futManual ? Math.max(0, Math.round((C.used - st - C.spent) * 100) / 100) : C.future;
        const other = Math.round((C.used - st - C.spent - fut) * 100) / 100;
        return `<span><b>Toplam borç</b></span><b class="num">${money(C.used)}</b>
          <span>· ${known ? "Ekstre borcu" + (D.paid >= 0.01 ? " (kalan)" : "") : fut >= 0.01 ? "Önceki dönem borcu" : "Önceki dönem / taksit"}</span><b class="num">${money(st)}</b>
          <span>· Dönem içi harcamalar</span><b class="num">${money(C.spent)}</b>
          ${fut >= 0.01 || known ? `<span>· Gelecek dönem taksitleri${C.instAct && !C.futManual && !known ? ` (${C.instAct} alışveriş)` : ""}</span><b class="num">${money(fut)}</b>` : ""}
          ${Math.abs(other) >= 0.5 ? `<span>· Fark (provizyon, faiz, ücret, yuvarlama)</span><b class="num">${money(other)}</b>` : ""}`; })()}
      <span>Toplam limit</span><b class="num">${money(C.lim)}</b>
      <span>Dönem</span><b>${dshort(C.start)} – ${C.nextCut ? dshort(C.nextCut) + " (kesim)" : "bugün"}</b>
    </div>
    ${C.pct >= 0.8 ? `<div class="neg" style="font-size:.78rem">Limitin %${Math.round(C.pct * 100)} kadarı dolu</div>` : ""}
    ${!a.cutDay ? `<div class="muted" style="font-size:.74rem">Hesap kesim günü girilmedi; dönem ay başından sayılıyor.</div>` : ""}
    ${a.limitSyncAt ? `<div class="muted" style="font-size:.74rem">Bankayla eşitlendi: ${tfmt.format(new Date(a.limitSyncAt))}</div>` : ""}
    <button type="button" class="btn small" data-card-sync="${esc(a.id)}" style="justify-self:start">🏦 Bankayla eşitle</button></div>`;
}
// Mobil bankacılıktaki 4 değeri gir → kart özeti bankayla birebir aynı olsun
function cardSyncForm(a) {
  const C = cardSummary(a) || { lim: +a.limit || 0, avail: 0, spent: 0, future: 0 };
  openSheet(`${accName(a)} · bankayla eşitle`, `<form class="form" id="frm" data-kind="cardsync" data-id="${esc(a.id)}">
    <p class="small-note" style="margin:0">Mobil bankacılıktaki kart ekranında yazan rakamları gir. Uygulama borcu, dönem içi harcamaları ve gelecek taksitleri buna göre ayarlar; bundan sonraki işlemler üstüne eklenir.</p>
    <div class="f2"><label>Toplam limit (₺)<input id="f-limit" inputmode="decimal" value="${amtStr(C.lim)}"></label>
      <label>Kullanılabilir limit (₺)<input id="f-avail" inputmode="decimal" value="${a.limitSyncAt || C.avail ? amtStr(Math.round(C.avail * 100) / 100) : ""}" placeholder="Örn. 62.207,26"></label></div>
    <div class="f2"><label>Dönem içi harcamalar (₺)<input id="f-spent" inputmode="decimal" value="${amtStr(C.spent)}" placeholder="Örn. 21.493,24"></label>
      <label>Gelecek taksitler toplamı (₺)<input id="f-futinst" inputmode="decimal" value="${amtStr(C.future)}" placeholder="Örn. 6.009,83"></label></div>
    <label>Önceki dönem (ekstre) borcu (₺) <span class="muted" style="font-weight:400">(ödenmemiş ekstre yoksa 0)</span><input id="f-stmt" inputmode="decimal" value="${a.stmtDate ? amtStr(+a.stmtDebt || 0) || "0" : "0"}"></label>
    <div id="cs-prev" class="small-note" style="margin:0;border:1px solid var(--line);border-radius:10px;padding:10px"></div>
    <div class="foot"><span></span><div class="r"><button type="button" class="btn" data-close>Vazgeç</button><button class="btn primary">Eşitle</button></div></div></form>`);
  csPreview();
}
function csPreview() {
  const el = $("#cs-prev"); if (!el) return;
  const L = parseAmt($("#f-limit").value), A = parseAmt($("#f-avail").value), SP = parseAmt($("#f-spent").value) || 0, FU = parseAmt($("#f-futinst").value) || 0;
  if (!(L > 0) || !($("#f-avail").value) || !(A >= 0)) { el.innerHTML = "Kullanılabilir limiti yaz; borç hemen hesaplanır."; return; }
  const debt = Math.round((L - A) * 100) / 100, ST = parseAmt($("#f-stmt")?.value) || 0, prev = Math.round((debt - SP - FU - ST) * 100) / 100;
  el.innerHTML = `Toplam borç: <b>${money(debt)}</b> = ekstre <b>${money(ST)}</b> + dönem içi <b>${money(SP)}</b> + gelecek taksitler <b>${money(FU)}</b>${Math.abs(prev) >= 0.5 ? ` + <b class="${prev < 0 ? "neg" : ""}">${money(prev)}</b> <span class="muted">fark (provizyon, faiz, ücret olabilir)</span>` : ""}${prev < -0.5 ? `<br><span class="neg">Dönem içi + taksit, toplam borçtan büyük görünüyor; rakamları kontrol et.</span>` : ""}`;
}
function instListHtml(a) {
  const C = cardSummary(a), end = C ? C.end : TODAY;
  const list = S.txns.filter(t => t.accountId === a.id && instN(t)).map(t => {
    const n = instN(t), ps = instPieces(t), k = ps.filter(p => p.date <= end).length, rest = sum(ps.filter(p => p.date > end), p => p.amount);
    return { t, n, k: Math.min(k, n), per: ps[0].amount, rest, done: k >= n };
  }).filter(x => !x.done).sort((x, y) => y.rest - x.rest);
  if (!list.length) return "";
  return `<div style="display:grid;gap:6px;border:1px solid var(--line);border-radius:10px;padding:12px">
    <b style="font-size:.92rem">Devam eden taksitler</b>
    ${list.map(x => `<div style="display:flex;justify-content:space-between;gap:10px;font-size:.86rem"><span style="min-width:0"><b>${esc(x.t.note || catLabel(x.t))}</b><br><span class="muted">${dshort(x.t.date)} · ${money(x.t.amount)} · ${x.k}/${x.n}. taksit · aylık ${money(x.per)}</span></span><span class="num" style="text-align:right">kalan<br><b>${money(x.rest)}</b></span></div>`).join("")}
    <div class="small-note" style="margin:0">Toplam kalan taksit: <b>${money(sum(list, x => x.rest))}</b>. Limitten alışveriş anında tamamı düşer; her ay ekstreye bir taksit yansır.</div></div>`;
}
function creditCardsPanel() {
  const cards = S.accounts.filter(a => limitInfo(a) && !a.hide); if (!cards.length) return "";
  return `<section class="panel"><div class="ph"><div><h2>Kredi kartlarım</h2><p>Kalan limit ve bu dönemki harcama</p></div></div>
    <div class="grid g-2" style="gap:10px">${cards.map(a => `<div class="acard click" data-open-account="${esc(a.id)}" role="button" tabindex="0"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><b>${esc((a.group ? a.group + " · " : "") + a.name)}</b><button type="button" class="btn small primary" data-card-pay="${esc(a.id)}">💳 Öde</button></div>${cardSummaryHtml(a)}</div>`).join("")}</div></section>`;
}
function accCard(a) {
  const b = balanceOf(a), tx = S.txns.filter(t => t.accountId === a.id || t.toAccountId === a.id), last = tx.reduce((m, t) => t.date > m ? t.date : m, "");
  return `<div class="acard click" data-open-account="${esc(a.id)}" role="button" tabindex="0"><div style="display:flex;justify-content:space-between;gap:8px;align-items:start"><b style="min-width:0">${esc(a.name)}</b><span style="display:flex;gap:6px;align-items:center;flex:none"><button type="button" class="star" data-fav="${esc(a.id)}" aria-pressed="${!!a.fav}" title="${a.fav ? "Favorilerden çıkar" : "Favorilere ekle"}">${a.fav ? "★" : "☆"}</button><span class="pill ${a.kind === "kredi kartı" || a.kind === "kredi" ? "neg" : a.kind === "yatırım" || a.kind === "vadeli" || a.kind === "birikim" || a.kind === "bes" ? "pos" : "acc"}">${esc(kindLabel(a.kind))}</span></span></div>
    <div class="bal ${b < 0 ? "neg" : ""}" ${a.excl ? 'style="opacity:.6"' : ""}>${fmtAsset(b, accAsset(a))}</div>
    ${a.excl || a.hide ? `<div style="display:flex;gap:6px;flex-wrap:wrap">${a.excl ? `<span class="pill">toplam dışı</span>` : ""}${a.hide ? `<span class="pill">Özet'te gizli</span>` : ""}</div>` : ""}
    ${accAsset(a) !== "TRY" ? `<div class="muted" style="font-size:.82rem">≈ ${money(valueTRY(a))} · ${esc(assetOf(accAsset(a))[1])}</div>` : ""}
    ${limitInfo(a) ? cardSummaryHtml(a) : isCredit(a) ? `<div class="muted" style="font-size:.78rem">Limit girilmedi · düzenlemek için dokun</div>` : ""}
    ${isCredit(a) && balanceOf(a) < -0.005 ? `<button type="button" class="btn small primary" data-card-pay="${esc(a.id)}" style="justify-self:start">💳 Borç öde</button>` : ""}
    <div class="muted" style="font-size:.82rem">${tx.length} işlem${last ? ` · son ${dshort(last)}` : ""} · <span style="color:var(--accent)">işlemleri gör ›</span></div></div>`;
}
function updateOpenConv() {
  const el = $("#f-open-conv"); if (!el) return; const code = $("#f-asset")?.value || "TRY", n = parseAmt($("#f-open").value);
  el.textContent = code !== "TRY" && n ? `≈ ${money(n * (rateOf(code) || 0))} (1 ${unitOf(code)} = ${money(rateOf(code) || 0)})` : "";
}
function renameGroup(name) {
  openSheet("Grup adını değiştir", `<form class="form" id="frm" data-kind="rename-group" data-id="${esc(name)}">
    <label>Yeni ad<input id="f-gname" required value="${esc(name)}"></label>
    <p class="muted" style="margin:0;font-size:.85rem">Bu gruptaki ${accountGroups().find(g => g.name === name)?.list.length || 0} hesabın grubu değişecek.</p>
    ${formFoot(false)}</form>`);
}

/* --- Cariler --- */
function cariStats(c) {
  const op = pending().filter(p => p.contactId === c.id);
  const r = sum(op.filter(p => p.dir === "tahsilat"), p => p.amount), pp = sum(op.filter(p => p.dir === "ödeme"), p => p.amount);
  const tx = S.txns.filter(t => t.contactId === c.id);
  return { r, pp, net: r - pp, next: op.reduce((m, p) => !m || p.due < m.due ? p : m, null), tx, ciro: sum(tx, t => t.type === "gelir" ? txTRY(t) : t.type === "gider" ? -txTRY(t) : 0) };
}
function viewCariler() {
  const rows = S.contacts.map(c => ({ c, s: cariStats(c) })).sort((a, b) => Math.abs(b.s.net) - Math.abs(a.s.net));
  return `<section class="panel"><div class="ph"><div><h2>Cari hesaplar</h2><p>Müşteri ve tedarikçilerle açık alacak ve borçlar</p></div>
    <button class="btn primary" data-act="new-contact">+ Cari</button></div>
    <div class="tbl-wrap"><table><thead><tr><th>Cari</th><th>Tür</th><th class="r">Alacak</th><th class="r">Borç</th><th class="r">Net</th><th>Sıradaki vade</th><th class="r">Hareket toplamı</th></tr></thead><tbody>
    ${rows.map(({ c, s }) => `<tr class="click" data-show-contact="${esc(c.id)}"><td><b>${esc(c.name)}</b></td><td><span class="pill ${c.kind === "müşteri" ? "pos" : c.kind === "tedarikçi" ? "warn" : ""}">${esc(c.kind)}</span></td>
    <td class="r num pos">${s.r ? money(s.r) : "—"}</td><td class="r num neg">${s.pp ? money(s.pp) : "—"}</td><td class="r num ${s.net < 0 ? "neg" : s.net > 0 ? "pos" : "muted"}">${s.net ? signed(s.net) : "—"}</td>
    <td>${s.next ? `<span class="${s.next.due < TODAY ? "neg" : ""}">${dshort(s.next.due)}</span>` : "—"}</td><td class="r num">${s.tx.length ? signed(s.ciro) : "—"}</td></tr>`).join("") || `<tr><td colspan="7" class="muted">Henüz cari yok.</td></tr>`}
    </tbody></table></div></section>`;
}

/* --- Raporlar --- */
function periodRange(k) {
  const d = pd(TODAY), y = d.getFullYear(), m = d.getMonth();
  if (k === "bu-ay") return [iso(new Date(y, m, 1)), TODAY, "Bu ay"];
  if (k === "gecen-ay") return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0)), "Geçen ay"];
  if (k === "3-ay") return [iso(new Date(y, m - 2, 1)), TODAY, "Son 3 ay"];
  if (k === "yil") return [iso(new Date(y, 0, 1)), TODAY, "Bu yıl"];
  return ["0000-01-01", "9999-12-31", "Tümü"];
}
function catBars(list, color) {
  const tot = sum(list, txTRY); if (!tot) return `<p class="muted">Bu dönemde kayıt yok.</p>`;
  const m = {}; list.forEach(t => { const k = t.category || "Diğer"; (m[k] = m[k] || { v: 0, s: {} }).v += txTRY(t); if (t.sub) m[k].s[t.sub] = (m[k].s[t.sub] || 0) + txTRY(t); });
  const arr = Object.entries(m).sort((a, b) => b[1].v - a[1].v), mx = arr[0][1].v;
  return `<div class="bars">${arr.map(([k, o]) => { const subs = Object.entries(o.s).sort((a, b) => b[1] - a[1]); const rest = o.v - sum(subs, x => x[1]);
    const bar = `<div class="bar"><span>${esc(k)}${subs.length ? ` <span class="muted" style="font-size:.75rem">▸</span>` : ""}</span><div class="track"><div class="fill" style="width:${(o.v / mx * 100).toFixed(1)}%;background:${color}"></div></div><span class="num">${money0(o.v)} <span class="muted">%${Math.round(o.v / tot * 100)}</span></span></div>`;
    return subs.length ? `<details><summary style="list-style:none;cursor:pointer">${bar}</summary><div style="display:grid;gap:4px;margin:6px 0 8px 14px;font-size:.84rem">${subs.map(([s, v]) => `<div style="display:flex;justify-content:space-between;gap:8px"><span class="muted">${esc(s)}</span><span class="num">${money0(v)}</span></div>`).join("")}${rest > 0.5 ? `<div style="display:flex;justify-content:space-between;gap:8px"><span class="muted">Alt kategorisiz</span><span class="num">${money0(rest)}</span></div>` : ""}</div></details>` : bar;
  }).join("")}</div>`;
}
// Raporlar dönemi: Özet'teki gibi tarihli; karşılaştırma aynı uzunluktaki önceki dönemle
function repRange(k) {
  const d = pd(TODAY), y = d.getFullYear(), m = d.getMonth();
  const prevOf = (a, b) => { const n = diffDays(a, b) + 1; return { pa: addDays(a, -n), pb: addDays(a, -1) }; };
  let a, b = TODAY, lbl, cmp = "önceki dönem";
  if (k === "bu-ay") { a = iso(new Date(y, m, 1)); lbl = "Bu ay"; const pa = iso(new Date(y, m - 1, 1)); return { a, b, lbl, pa, pb: addDays(pa, d.getDate() - 1), cmp: "geçen ayın aynı günleri" }; }
  if (k === "gecen-ay") return { a: iso(new Date(y, m - 1, 1)), b: iso(new Date(y, m, 0)), lbl: "Geçen ay", pa: iso(new Date(y, m - 2, 1)), pb: iso(new Date(y, m - 1, 0)), cmp: "bir önceki ay" };
  if (k === "3-ay") { a = iso(new Date(y, m - 2, 1)); lbl = "Son 3 ay"; }
  else if (k === "6-ay") { a = iso(new Date(y, m - 5, 1)); lbl = "Son 6 ay"; }
  else if (k === "yil") { a = iso(new Date(y, 0, 1)); lbl = "Bu yıl"; return { a, b, lbl, pa: iso(new Date(y - 1, 0, 1)), pb: addDays(TODAY, -365), cmp: "geçen yılın aynı dönemi" }; }
  else if (k === "tumu") return { a: "0000-01-01", b: "9999-12-31", lbl: "Tüm kayıtlar", pa: null, pb: null, cmp: "" };
  else { a = addDays(TODAY, -29); lbl = "Son 30 gün"; cmp = "önceki 30 gün"; }
  return { a, b, lbl, ...prevOf(a, b), cmp };
}
const REP_P = [["30-gun", "30 gün"], ["bu-ay", "Bu ay"], ["gecen-ay", "Geçen ay"], ["3-ay", "3 ay"], ["6-ay", "6 ay"], ["yil", "Bu yıl"], ["tumu", "Tümü"]];
const repPer = () => REP_P.some(([k]) => k === ui.period) ? ui.period : "30-gun";
function viewRaporlar() {
  const per = repPer(), R = repRange(per), SC = scopeAccs(), inS = t => !SC || SC.has(t.accountId);
  const ALL = spreadTx(S.txns.filter(t => t.type !== "transfer" && inS(t))); // taksitler aylara bölünür, hesaplar arası hariç
  const inR = (t, a, b) => t.date >= a && t.date <= b;
  const tx = ALL.filter(t => inR(t, R.a, R.b)), ptx = R.pa ? ALL.filter(t => inR(t, R.pa, R.pb)) : [];
  const inc = tx.filter(t => t.type === "gelir"), exp = tx.filter(t => t.type === "gider");
  const I = sum(inc, txTRY), E = sum(exp, txTRY), N = I - E, rate = I ? Math.round(N / I * 100) : 0;
  const PI = sum(ptx.filter(t => t.type === "gelir"), txTRY), PE = sum(ptx.filter(t => t.type === "gider"), txTRY);
  const first = ALL.reduce((m, t) => t.date < m ? t.date : m, "9999"), lastD = per === "tumu" ? ALL.reduce((m, t) => t.date > m ? t.date : m, "") : R.b;
  const nDays = per === "tumu" ? (first < "9999" ? diffDays(first, lastD) + 1 : 1) : diffDays(R.a, R.b) + 1;
  const hasPrev = R.pa && ALL.some(t => t.date <= R.pb && t.date >= addDays(R.pa, -45));
  const ch = (v, p, inv) => { if (!hasPrev || !(p > 0)) return ""; const c = (v - p) / p, bad = inv ? c < -0.1 : c > 0.1, good = inv ? c > 0.1 : c < -0.1; return ` · <span class="${bad ? "neg" : good ? "pos" : "muted"}">${c >= 0 ? "▲" : "▼"} %${Math.abs(Math.round(c * 100))}</span>`; };
  const kpi = (l, v, sub, cls = "") => `<div class="kpi" style="padding:4px 0"><div class="lbl">${l}</div><div class="val ${cls}">${v}</div><div class="sub">${sub}</div></div>`;
  // kategori karşılaştırma
  const catCmp = (type, color) => {
    const cur = {}, prv = {}, cnt = {};
    tx.filter(t => t.type === type).forEach(t => { const k = t.category || "Diğer"; cur[k] = (cur[k] || 0) + txTRY(t); cnt[k] = (cnt[k] || 0) + 1; });
    ptx.filter(t => t.type === type).forEach(t => { const k = t.category || "Diğer"; prv[k] = (prv[k] || 0) + txTRY(t); });
    const tot = sum(Object.values(cur), x => x), arr = Object.entries(cur).sort((x, y) => y[1] - x[1]); if (!arr.length) return `<p class="muted">Bu dönemde kayıt yok.</p>`;
    const mx = arr[0][1];
    return arr.map(([k, v], i) => { const p = prv[k] || 0, c = hasPrev && p > 0 ? (v - p) / p : null;
      return `<div style="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 10px;padding:8px 0;border-top:1px solid var(--line)">
        <div style="min-width:0"><b ${i === 0 ? `style="color:${color}"` : ""}>${esc(k)}</b> <span class="muted" style="font-size:.78rem">%${Math.round(v / tot * 100)} · ${cnt[k]} işlem</span></div>
        <div class="num" style="text-align:right;font-weight:${i < 3 ? 600 : 400}">${money(v)}</div>
        <div style="grid-column:1/-1;height:7px;background:var(--surface-2);border-radius:4px;overflow:hidden"><div style="width:${(v / mx * 100).toFixed(1)}%;height:100%;background:${color};opacity:${i < 3 ? 1 : .6}"></div></div>
        ${hasPrev ? `<div class="muted" style="font-size:.76rem;grid-column:1/-1;text-align:right">${R.cmp}: ${p ? money0(p) : "yok"}${c != null ? ` <span class="${(type === "gider" ? c > 0.1 : c < -0.1) ? "neg" : (type === "gider" ? c < -0.1 : c > 0.1) ? "pos" : "muted"}">${c >= 0 ? "▲" : "▼"} %${Math.abs(Math.round(c * 100))}</span>` : p ? "" : ` <span class="muted">yeni</span>`}</div>` : ""}</div>`; }).join("");
  };
  // aylık trend: son 12 ay (seçili dönemin ayları vurgulu)
  const ms = (() => { const out = [], d = pd(TODAY); for (let i = 11; i >= 0; i--) out.push(iso(new Date(d.getFullYear(), d.getMonth() - i, 1)).slice(0, 7)); return out; })()
    .map(m => ({ m, i: sum(ALL.filter(t => t.type === "gelir" && monthKey(t.date) === m), txTRY), e: sum(ALL.filter(t => t.type === "gider" && monthKey(t.date) === m), txTRY) })).filter((x, k, arr) => x.i || x.e || arr.slice(0, k).some(y => y.i || y.e));
  const mMax = Math.max(1, ...ms.map(x => Math.max(x.i, x.e))), withData = ms.filter(x => x.e > 0 && x.m < TODAY.slice(0, 7)), avgE = withData.length ? sum(withData, x => x.e) / withData.length : 0;
  const inPer = m => per === "tumu" || (m + "-31" >= R.a && m + "-01" <= R.b);
  // hesaplara göre
  const byAcc = {}; tx.forEach(t => { const o = byAcc[t.accountId] = byAcc[t.accountId] || { i: 0, e: 0, c: {} }; if (t.type === "gelir") o.i += txTRY(t); else { o.e += txTRY(t); const k = t.category || "Diğer"; o.c[k] = (o.c[k] || 0) + txTRY(t); } });
  const accArr = Object.entries(byAcc).filter(([id]) => acc(id)).sort((x, y) => y[1].e - x[1].e);
  const top = {}; tx.forEach(t => { if (t.contactId) top[t.contactId] = (top[t.contactId] || 0) + (t.type === "gelir" ? txTRY(t) : -txTRY(t)); });
  const topArr = Object.entries(top).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).slice(0, 6);
  const big = exp.slice().sort((x, y) => txTRY(y) - txTRY(x)).slice(0, 8);
  const twoCol = `grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr))`;
  return `<section class="panel"><div class="ph" style="align-items:flex-start"><div style="min-width:0"><h2>Rapor</h2>
      <p><b>${esc(scopeLabel())}</b> · ${R.lbl}${per === "tumu" ? "" : `: <b>${dshort(R.a)} – ${dshort(R.b)}</b> (${nDays} gün)`} · ${tx.length} işlem</p></div>
    <div style="display:grid;gap:6px;justify-items:end;max-width:100%">${scopeSelect()}
      <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end"><button class="btn small" data-act="cats">Kategoriler</button><button class="btn small" data-act="csv">CSV indir</button></div></div></div>
    <div class="seg" role="group" aria-label="Dönem" style="margin-bottom:10px;flex-wrap:wrap">${REP_P.map(([k, l]) => `<button type="button" data-period="${k}" aria-pressed="${per === k}">${l}</button>`).join("")}</div>
    ${SC && !SC.size ? `<div class="notice warn" style="margin:0 0 10px"><span>${ui.anScope === "fav" ? "Henüz favori hesabın yok. Hesaplar'da ☆ işaretine dokun." : "Seçili hesap bulunamadı."}</span><button class="btn small" data-an-scope="all">Tüm hesaplar</button></div>` : ""}
    <div class="grid g-kpi" style="grid-template-columns:repeat(auto-fit,minmax(140px,1fr))">
      ${kpi("Gelir", money0(I), `${inc.length} işlem${ch(I, PI, true)}`, "pos")}
      ${kpi("Gider", money0(E), `${exp.length} işlem${ch(E, PE)}`, "neg")}
      ${kpi("Net", signed(N).replace(/,\d\d$/, ""), N < 0 ? "harcama gelirden fazla" : "kenara kalan", N < 0 ? "neg" : "pos")}
      ${kpi("Tasarruf oranı", I ? `${rate < 0 ? "−" : ""}%${Math.abs(rate)}` : "—", I ? "net ÷ gelir" : "gelir kaydı yok", rate < 0 ? "neg" : "")}
      ${kpi("Günlük ortalama gider", money0(E / nDays), `aylık hızı ≈ ${money0(E / nDays * 30)}`)}
      ${hasPrev ? kpi(`Karşılaştırma`, money0(PE), `${esc(R.cmp)} gideri`) : ""}
    </div>
    <p class="small-note" style="margin:6px 0 0">Kendi hesapların arasındaki aktarımlar (Hesaplar arası) dahil değil; taksitli alışverişler aylara bölünerek sayılır. Filtre Özet'teki analizle ortaktır.</p></section>
  <section class="panel"><div class="ph"><div><h2>Aylık gelir ve gider</h2><p>Son 12 ay${avgE ? ` · tamamlanan aylarda ortalama gider <b>${money0(avgE)}</b>` : ""}</p></div>
    <div class="legend"><span><i style="background:var(--pos)"></i>Gelir</span><span><i style="background:var(--neg)"></i>Gider</span></div></div>
    ${ms.length ? ms.slice().reverse().map(x => `<div style="display:grid;grid-template-columns:88px minmax(0,1fr) auto;gap:4px 10px;align-items:center;padding:7px 0;border-top:1px solid var(--line);${inPer(x.m) ? "" : "opacity:.55"}">
      <span style="font-size:.86rem">${mfmt.format(pd(x.m + "-01"))} ${x.m.slice(0, 4)}${x.m === TODAY.slice(0, 7) ? ` <span class="muted" style="font-size:.72rem">(${pd(TODAY).getDate()} gün)</span>` : ""}</span>
      <div style="display:grid;gap:3px"><div style="height:7px;width:${(x.i / mMax * 100).toFixed(1)}%;background:var(--pos);border-radius:3px"></div><div style="height:7px;width:${(x.e / mMax * 100).toFixed(1)}%;background:var(--neg);border-radius:3px"></div></div>
      <span class="num" style="text-align:right;font-size:.84rem"><span class="pos">${money0(x.i)}</span><br><span class="neg">${money0(x.e)}</span> · <b class="${x.i - x.e < 0 ? "neg" : ""}">${signed(x.i - x.e).replace(/,\d\d$/, "")}</b></span></div>`).join("") : `<p class="muted">Kayıt yok.</p>`}</section>
  <section class="grid g-2" style="${twoCol}">
    <div class="panel"><div class="ph"><div><h2>Giderler kategoriye göre</h2><p>${hasPrev ? `${esc(R.cmp)} ile karşılaştırmalı` : ""}</p></div></div>${catCmp("gider", "var(--neg)")}</div>
    <div class="panel"><div class="ph"><h2>Gelirler kategoriye göre</h2></div>${catCmp("gelir", "var(--pos)")}</div>
  </section>
  <section class="grid g-2" style="${twoCol}">
    <div class="panel"><div class="ph"><div><h2>Hesaplara göre</h2><p>dokun: o hesabı filtrele</p></div></div><div class="list">
      ${accArr.map(([id, o]) => { const a = acc(id), cs = Object.entries(o.c).sort((x, y) => y[1] - x[1]), tc = cs.find(([k]) => !/^Diğer/.test(k)) || cs[0];
        return `<div class="row click" data-rep-scope="${esc(id)}" style="display:block;padding:9px 2px"><div style="display:flex;justify-content:space-between;gap:8px"><span class="t" style="min-width:0">${a.fav ? "⭐ " : ""}${esc(accName(a))}</span><span class="num"><span class="neg">−${money0(o.e)}</span>${o.i ? ` · <span class="pos">+${money0(o.i)}</span>` : ""}</span></div>
          <div class="m">${o.e ? `%${Math.round(o.e / (E || 1) * 100)} gider${tc ? ` · en çok <b style="color:var(--ink)">${esc(tc[0])}</b> ${money0(tc[1])}` : ""}` : "gider yok"}</div></div>`; }).join("") || `<p class="muted">Bu dönemde kayıt yok.</p>`}</div></div>
    <div class="panel"><div class="ph"><h2>En büyük harcamalar</h2></div><div class="list">
      ${big.map(t => `<div class="row click" data-edit-txn="${esc(t.instOf || t.id)}" style="padding:8px 2px"><div style="min-width:0"><div class="t" style="font-size:.9rem">${esc(payee(t.note) || catLabel(t))}</div><div class="m">${dshort(t.date)} · ${esc(catLabel(t))} · ${esc(accName(acc(t.accountId)) || "")}${t.instK ? ` · ${t.instK}/${instN(t)}. taksit` : ""}</div></div><div class="amt neg">${money(txTRY(t))}</div></div>`).join("") || `<p class="muted">Gider yok.</p>`}</div></div>
  </section>
  ${topArr.length ? `<section class="panel"><div class="ph"><h2>Carilere göre hareket</h2></div><div class="list">
    ${topArr.map(([id, v]) => { const c = con(id); return `<div class="row click" data-show-contact="${esc(id)}"><div class="t">${esc(c ? c.name : "Silinmiş cari")}</div><div class="amt ${v < 0 ? "neg" : "pos"}">${signed(v)}</div></div>`; }).join("")}</div></section>` : ""}`;
}
function saveFile(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function exportCsv() {
  const R = repRange(repPer()), a = R.a, b = R.b, SC = scopeAccs(), lbl = R.lbl + (SC ? " " + scopeLabel() : "");
  const tx = S.txns.filter(t => t.date >= a && t.date <= b && (!SC || SC.has(t.accountId) || SC.has(t.toAccountId))).sort((x, y) => x.date < y.date ? -1 : 1);
  const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [["Tarih", "Tür", "Tutar", "Birim", "TL karşılığı", "Kategori", "Alt kategori", "Hesap", "Hedef hesap", "Cari", "Not"].map(q).join(";")];
  const nc = n => String(Math.round(n * 1000) / 1000).replace(".", ",");
  tx.forEach(t => lines.push([t.date, t.type, nc(t.amount), unitOf(txAsset(t)), t.type === "transfer" ? "" : nc(Math.round(txTRY(t) * 100) / 100), t.category, t.sub || "", acc(t.accountId) ? accName(acc(t.accountId)) : "", acc(t.toAccountId) ? accName(acc(t.toAccountId)) : "", con(t.contactId)?.name, t.note].map(q).join(";")));
  saveFile(`kasa-defteri-${lbl.toLocaleLowerCase("tr").replace(/\s+/g, "-")}.csv`, "﻿" + lines.join("\r\n"), "text/csv;charset=utf-8");
}

/* ---------- sheets / forms ---------- */
function openSheet(title, body) {
  $("#sheetRoot").innerHTML = `<div class="overlay" id="ov"><div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h3>${esc(title)}</h3><button class="btn ghost small" data-close aria-label="Kapat">✕</button></div>${body}</div></div>`;
  const f = $("#sheetRoot input:not([type=hidden]),#sheetRoot select"); if (f && matchMedia("(pointer:fine)").matches) setTimeout(() => f.focus(), 30);
}
const closeSheet = () => { $("#sheetRoot").innerHTML = ""; };
const opt = (arr, sel, blank) => (blank != null ? `<option value="">${blank}</option>` : "") + arr.map(([v, l]) => `<option value="${esc(v)}" ${v === sel ? "selected" : ""}>${esc(l)}</option>`).join("");
const accOpts = sel => accountGroups().map(g => `<optgroup label="${esc(g.name)}">${g.list.map(a => `<option value="${esc(a.id)}" ${a.id === sel ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</optgroup>`).join("");
const conOpts = sel => opt(S.contacts.map(c => [c.id, c.name]), sel, "— Cari yok —");
const amtUnit = a => { const c = accAsset(a); return c === "TRY" ? "₺" : unitOf(c) === "gr" || unitOf(c) === "adet" ? unitOf(c) + " · " + assetOf(c)[1] : unitOf(c); };
const amtStr = n => n ? String(n).replace(".", ",") : "";
const delBtn = has => has ? `<button type="button" class="btn danger" data-del>Sil</button>` : "<span></span>";
const formFoot = has => `<div class="foot">${delBtn(has)}<div class="r"><button type="button" class="btn" data-close>Vazgeç</button><button class="btn primary" type="submit">Kaydet</button></div></div>`;

function txnForm(t, presetType) {
  if (!S.accounts.length) { toast("Önce bir hesap ekle."); return accountForm(); }
  const type = t?.type || presetType || "gider";
  const accId = t?.accountId || ls.get("kd-last-acc") || S.accounts[0].id;
  openSheet(t?.id ? "İşlemi düzenle" : "Yeni işlem", `<form class="form" id="frm" data-kind="txn" data-id="${esc(t?.id || "")}" data-bill="${esc(t?.billId ? t.billId + "|" + t.billMonth : "")}">
    <div class="seg" role="group" aria-label="İşlem türü">${["gelir", "gider", "transfer"].map(x => `<button type="button" data-ttype="${x}" aria-pressed="${type === x}">${x[0].toLocaleUpperCase("tr") + x.slice(1)}</button>`).join("")}</div>
    <input type="hidden" id="f-type" value="${type}">
    <div class="f2"><label>${type === "transfer" ? "Çıkış hesabı" : "Hesap"}<select id="f-acc">${accOpts(acc(accId) ? accId : S.accounts[0].id)}</select></label>
    ${type === "transfer" ? `<label>Giriş hesabı<select id="f-to">${accOpts(t?.toAccountId || S.accounts.find(x => x.id !== accId)?.id)}</select></label>` : `<label>Tarih<input id="f-date" type="date" required value="${esc(t?.date || TODAY)}"></label>`}</div>
    <div class="f2"><label><span id="f-amt-lbl">Tutar</span><span style="display:flex;gap:6px"><input id="f-amount" inputmode="decimal" required placeholder="0,00" value="${amtStr(t?.fx ? t.fx.amt : t?.amount)}" style="flex:1;min-width:0">${type !== "transfer" ? `<select id="f-cur" aria-label="Para birimi" style="width:auto;flex:none">${FX_CURS.map(c => `<option value="${c}" ${c === (t?.fx?.cur || accAsset(acc(accId) || S.accounts[0])) ? "selected" : ""}>${esc(unitOf(c) === "₺" ? "TL" : c)}</option>`).join("")}</select>` : ""}</span></label>
    ${type === "transfer" ? `<label>Tarih<input id="f-date" type="date" required value="${esc(t?.date || TODAY)}"></label>` : `<label id="f-rate-row" hidden><span id="f-rate-lbl">Kur</span><input id="f-rate" inputmode="decimal" value="${t?.rate ? amtStr(t.rate) : ""}"></label>`}</div>
    ${type === "transfer" ? `<label id="f-toamt-row" hidden><span id="f-toamt-lbl">Giriş miktarı</span><input id="f-toamt" inputmode="decimal" value="${t?.toAmount != null ? amtStr(t.toAmount) : ""}"></label>` : ""}
    ${type !== "transfer" ? `<div id="f-fx-row" class="f2" hidden><label><span id="f-fxrate-lbl">Kur</span><input id="f-fxrate" inputmode="decimal" value="${t?.fx?.rate ? amtStr(t.fx.rate) : ""}"></label>
      <label><span id="f-fxacc-lbl">Hesaptan düşen</span><input id="f-fxacc" inputmode="decimal" value="${t?.fx && t.fx.exact ? amtStr(t.amount) : ""}" placeholder="kura göre hesaplanır"></label></div>` : ""}
    <p id="f-conv" class="small-note" style="margin:0" hidden></p>
    ${type === "gider" ? `<label id="f-inst-row" hidden>Taksit<select id="f-inst">${INST_OPTS.map(n => `<option value="${n}" ${n === (+t?.inst || 1) ? "selected" : ""}>${n === 1 ? "Peşin (tek çekim)" : n + " taksit"}</option>`).join("")}</select></label><p id="f-inst-note" class="small-note" style="margin:0" hidden></p>` : ""}
    ${type !== "transfer" ? catFields(type, t?.category, t?.sub) + `<label>Cari<select id="f-con">${conOpts(t?.contactId || "")}</select></label>` : ""}
    <label>Not<input id="f-note" value="${esc(t?.note || "")}" placeholder="İsteğe bağlı"></label>
    ${type !== "transfer" ? `<button type="button" class="btn ghost small" data-act="cats" style="justify-self:start;padding-left:0">Kategorileri düzenle</button>` : ""}
    ${formFoot(t?.id)}</form>`);
  updateTxnUnits();
}
function updateTxnUnits() {
  const f = $("#frm"); if (!f || f.dataset.kind !== "txn") return;
  const type = $("#f-type").value, a = acc($("#f-acc").value), code = accAsset(a);
  $("#f-amt-lbl").textContent = `Tutar (${amtUnit(a)})`;
  const amt = parseAmt($("#f-amount").value), conv = $("#f-conv");
  conv.hidden = true;
  // başka para birimiyle yapılan gelir/gider (ör. USD yazılım aboneliği TL karttan)
  const cs = $("#f-cur"); let fxOn = false;
  if (cs) {
    const isCur = assetOf(code)[3] === "Para"; cs.hidden = !isCur;
    if (!cs.value || !FX_CURS.includes(cs.value)) cs.value = isCur ? code : "TRY";
    [...cs.options].forEach(o => { o.textContent = o.value === code ? (o.value === "TRY" ? "TL" : o.value) + " (hesap)" : (o.value === "TRY" ? "TL" : o.value); });
    const fc = isCur ? cs.value : code, fx = fc !== code, row = $("#f-fx-row"); row.hidden = !fx;
    if (fx) {
      fxOn = true; if ($("#f-rate-row")) $("#f-rate-row").hidden = true;
      $("#f-amt-lbl").textContent = `Tutar (${fc === "TRY" ? "₺" : fc})`;
      const live = rateOf(fc) / (rateOf(code) || 1), ri = $("#f-fxrate"); $("#f-fxrate-lbl").textContent = `Kur (1 ${fc === "TRY" ? "₺" : fc} = ? ${amtUnit(a)})`;
      ri.placeholder = live ? String(Math.round(live * 10000) / 10000).replace(".", ",") + (rateSource(fc) === "canlı" ? " (güncel)" : "") : "";
      $("#f-fxacc-lbl").textContent = `Hesaptan düşen (${amtUnit(a)})`;
      const r = parseAmt(ri.value) || live, exact = parseAmt($("#f-fxacc").value), calc = amt > 0 && r ? Math.round(amt * r * 100) / 100 : null;
      $("#f-fxacc").placeholder = calc ? String(calc).replace(".", ",") + " (kura göre)" : "kura göre hesaplanır";
      if (amt > 0) { conv.hidden = false; conv.textContent = exact > 0 ? `${fmtAsset(amt, fc)} → hesaptan ${fmtAsset(exact, code)} düşer (gerçek kur ${String(Math.round(exact / amt * 10000) / 10000).replace(".", ",")})` : calc ? `${fmtAsset(amt, fc)} ≈ ${fmtAsset(calc, code)} hesaptan düşer · ${parseAmt(ri.value) ? "girilen kur" : "güncel kur"}. Bankadaki tutar farklıysa "Hesaptan düşen"e yaz.` : "Kur bulunamadı; kuru ya da hesaptan düşen tutarı yaz."; }
    }
  }
  if ($("#f-inst-row")) {
    const show = type === "gider" && isCredit(a), n = +$("#f-inst").value || 1; $("#f-inst-row").hidden = !show;
    const note = $("#f-inst-note"); note.hidden = !(show && n > 1);
    if (show && n > 1) note.textContent = `Aylık ${amt > 0 ? money(amt / n) : "—"} × ${n} ay. Kart limitinden tamamı (${amt > 0 ? money(amt) : "toplam"}) şimdi düşer; harcama analizi ve dönem içi harcamalar her aya bir taksit yazar.`;
  }
  if (type !== "transfer" && !fxOn) {
    const row = $("#f-rate-row"); row.hidden = code === "TRY";
    if (code !== "TRY") {
      $("#f-rate-lbl").textContent = `Kur (1 ${unitOf(code)} = ? ₺)`;
      const inp = $("#f-rate"); inp.placeholder = String(rateOf(code) || "").replace(".", ",");
      const r = parseAmt(inp.value) || rateOf(code);
      if (amt > 0 && r) { conv.hidden = false; conv.textContent = `≈ ${money(amt * r)} · ${assetOf(code)[1]} için ${rateSource(code) === "canlı" && !parseAmt(inp.value) ? "güncel kur" : "girilen kur"} kullanılıyor`; }
    }
  } else if (type === "transfer") {
    const b = acc($("#f-to").value), c2 = accAsset(b), row = $("#f-toamt-row"); row.hidden = code === c2;
    if (code !== c2) {
      $("#f-toamt-lbl").textContent = `Giriş miktarı (${amtUnit(b)})`;
      const r1 = rateOf(code), r2 = rateOf(c2), sug = amt > 0 && r1 && r2 ? Math.round(amt * r1 / r2 * 1000) / 1000 : null;
      $("#f-toamt").placeholder = sug != null ? String(sug).replace(".", ",") + " (kura göre)" : "";
      const got = parseAmt($("#f-toamt").value) || sug;
      if (amt > 0 && got) { conv.hidden = false; const tl = code === "TRY" ? amt : c2 === "TRY" ? got : amt * r1; conv.textContent = `${fmtAsset(amt, code)} → ${fmtAsset(got, c2)} · birim fiyat ${money(code === "TRY" ? amt / got : got / amt * (c2 === "TRY" ? 1 : r2))}${code === "TRY" ? " / " + unitOf(c2) : " / " + unitOf(code)}`; }
    }
  }
}
function planForm(p) {
  const dir = p?.dir || "ödeme";
  openSheet(p?.id ? "Vadeyi düzenle" : "Yeni vade", `<form class="form" id="frm" data-kind="plan" data-id="${esc(p?.id || "")}">
    <div class="seg" role="group" aria-label="Yön">${[["tahsilat", "Tahsilat (alacak)"], ["ödeme", "Ödeme (borç)"]].map(([v, l]) => `<button type="button" data-pdir="${v}" aria-pressed="${dir === v}">${l}</button>`).join("")}</div>
    <input type="hidden" id="f-dir" value="${dir}">
    <div class="f2"><label>Tutar (₺)<input id="f-amount" inputmode="decimal" required placeholder="0,00" value="${amtStr(p?.amount)}"></label>
    <label>Vade tarihi<input id="f-due" type="date" required value="${esc(p?.due || addDays(TODAY, 7))}"></label></div>
    <label>Cari<select id="f-con">${conOpts(p?.contactId || "")}</select></label>
    <div id="f-catwrap">${catFields(dir, p?.category, p?.sub)}</div>
    <div class="f2"><label>Tekrar<select id="f-rep">${opt([["yok", "Tek seferlik"], ["aylık", "Her ay"]], p?.repeat || "yok")}</select></label>
    <label>Bildirim<select id="f-remind">${opt(REMIND_OPTS, String(p?.remind ?? 3))}</select></label></div>
    <label>Not<input id="f-note" value="${esc(p?.note || "")}" placeholder="Fatura no, açıklama"></label>
    ${p?.status === "tamam" ? `<p class="muted" style="margin:0;font-size:.85rem">Bu vade ${p.doneDate ? dshort(p.doneDate) : ""} tarihinde tamamlandı.</p>` : ""}
    ${formFoot(p?.id)}</form>`);
}
function accountForm(a) {
  openSheet(a ? "Hesabı düzenle" : isCash({ kind: ui.newKind }) ? "Yeni nakit hesabı" : "Yeni hesap", `<form class="form" id="frm" data-kind="account" data-id="${esc(a?.id || "")}">
    <div class="f2"><label><span id="f-group-lbl">${isCash(a || { kind: ui.newKind }) ? "Grup" : "Banka / Grup"}</span><input id="f-group" list="dl-groups" value="${esc(a ? (a.group || inferGroup(a.name)) : (ui.newGroup || ""))}" placeholder="${isCash(a || { kind: ui.newKind }) ? "Nakit" : "Örn. Ziraat"}"><datalist id="dl-groups">${groupNames().map(g => `<option value="${esc(g)}">`).join("")}</datalist></label>
    <label>Hesap adı<input id="f-name" required value="${esc(a?.name || "")}" placeholder="${isCash(a || { kind: ui.newKind }) ? "Örn. Cüzdan, Kasa, Evdeki dolar" : "Örn. Bankomat, Yatırım, Bonus kart"}"></label></div>
    <div class="f2"><label>Tür<select id="f-kind">${opt(KINDS, a?.kind || ui.newKind || "banka")}</select></label>
    <label>Para / varlık cinsi<select id="f-asset">${assetOptions(a?.asset || "TRY")}</select></label></div>
    <div id="f-limit-box" ${isCredit(a || { kind: ui.newKind }) ? "" : "hidden"} style="display:grid;gap:10px;border:1px solid var(--line);border-radius:10px;padding:12px">
      <b style="font-size:.92rem">Kart / kredi limiti</b>
      <div class="f2"><label>Toplam limit (₺)<input id="f-limit" inputmode="decimal" value="${a && a.limit ? amtStr(a.limit) : ""}" placeholder="Örn. 90.000"></label>
      <label>Bankadaki güncel kalan limit (₺)<input id="f-avail" inputmode="decimal" placeholder="Örn. 37.253,42"></label></div>
      <div class="f2"><label>Dönem içi harcamalar (₺)<input id="f-spent" inputmode="decimal" placeholder="Örn. 48.534,82"></label>
      <label>Hesap kesim günü<input id="f-cut" inputmode="numeric" value="${a && a.cutDay ? a.cutDay : ""}" placeholder="Ayın kaçı? Örn. 15"></label></div>
      <div class="f2"><label>Son ekstre borcu (₺)<input id="f-sdebt" inputmode="decimal" value="${a && a.stmtDebt ? amtStr(a.stmtDebt) : ""}" placeholder="Ekstredeki dönem borcu"></label>
      <label>Asgari ödeme (₺)<input id="f-minpay" inputmode="decimal" value="${a && a.minPay ? amtStr(a.minPay) : ""}" placeholder="Boşsa hesaplanır"></label></div>
      <label>Gelecek dönem taksitleri toplamı (₺) <span class="muted" style="font-weight:400">(bankada "kalan taksit"; boşsa hesaplanır)</span><input id="f-futinst" inputmode="decimal" value="${a && a.futInst != null && a.futInst !== "" ? amtStr(a.futInst) : ""}" placeholder="Örn. 5.403,51"></label>
      <div class="f2"><label>Son ödeme tarihi<input id="f-due" type="date" value="${esc(a?.dueDate || "")}"></label>
      <label>Son ödeme günü <span class="muted" style="font-weight:400">(ayın kaçı; ekstre yoksa hatırlatma buna göre)</span><input id="f-dueday" inputmode="numeric" value="${a && a.dueDay ? a.dueDay : ""}" placeholder="Örn. 19"></label>
      <label>Ödeme hatırlatması<select id="f-payremind">${opt(REMIND_OPTS, a && a.payRemind != null && a.payRemind !== "" ? String(a.payRemind) : "3")}</select></label></div>
      <label>Borç hangi hesaptan ödenir?<select id="f-payfrom"><option value="">— Otomatik —</option>${payAccs().map(x => `<option value="${esc(x.id)}" ${a && a.payFrom === x.id ? "selected" : ""}>${esc(accName(x))}</option>`).join("")}</select></label>
      <div class="f2"><label>Asgari ödeme oranı<select id="f-minrate">${opt([["", "Otomatik" + (a ? ` (%${Math.round(minRate({ ...a, minRate: 0 }) * 100)})` : "")], ["0.2", "%20"], ["0.4", "%40"], ["1", "%100 (borcun tamamı)"]], a && a.minRate ? String(a.minRate) : "")}</select></label></div>
      <label>Ekstre SMS'ini yapıştır <span class="muted" style="font-weight:400">(borç, asgari ve son ödeme otomatik dolar)</span><textarea id="f-sms" rows="2" placeholder="Değerli müşterimiz, 4311 ile biten kartınızın ekstresi kesildi. Toplam Borç: … Asgari Ödeme Tutarı: … Son Ödeme Tarihi: …"></textarea></label>
      <p class="small-note" style="margin:0" id="f-avail-hint">Kalan limiti bankanın uygulamasından bakıp yazarsan, borç buna göre eşitlenir. Ekstreden gelen tutarlarla oluşan farklar böylece düzelir.</p>
    </div>
    ${a && isCredit(a) ? instListHtml(a) : ""}
    <label>Ekstre tanıma bilgisi <span class="muted" style="font-weight:400">(IBAN, hesap-ek no ya da kart son 4 hane; virgülle)</span><input id="f-ids" value="${esc((a?.ids || []).map(idLabel).join(", "))}" placeholder="Örn. TR26 0020 …, 8094007-18, 9099"></label>
    <p class="small-note" style="margin:-4px 0 0">Ekstre yüklediğinde kendiliğinden öğrenilir. Aynı bankada birden çok hesabın varsa ekstrelerin doğru hesaba gitmesini bu sağlar.</p>
    <div style="display:grid;gap:6px;border:1px solid var(--line);border-radius:10px;padding:10px 12px">
      <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="f-fav" style="width:auto" ${a?.fav ? "checked" : ""}> ⭐ Favorilere ekle <span class="muted" style="font-size:.82rem">(Hesaplar'ın en üstünde, Özet filtresinde)</span></label>
      <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="f-excl" style="width:auto" ${a?.excl ? "checked" : ""}> Toplamlara dahil etme <span class="muted" style="font-size:.82rem">(net pozisyon, varlıklar, nakit akışı)</span></label>
      <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="f-hide" style="width:auto" ${a?.hide ? "checked" : ""}> Özet'te gizle <span class="muted" style="font-size:.82rem">(Hesaplar'da görünmeye devam eder)</span></label>
      <p class="small-note" style="margin:0">BES, borsa, emeklilik gibi hemen kullanamayacağın birikimler için uygun. İşlemleri ve bakiyesi tutulmaya devam eder.</p></div>
    <label><span id="f-open-lbl">Açılış bakiyesi (${amtUnit(a || { asset: "TRY" })})</span><input id="f-open" inputmode="decimal" value="${amtStr(a?.opening) || "0"}"></label>
    <p id="f-open-conv" class="small-note" style="margin:0"></p>
    <p class="muted" style="margin:0;font-size:.82rem">Aynı bankadaki hesaplar (bankomat, yatırım, kredi kartı) aynı grupta toplanır. Kredi kartı ve kredi borcunu eksi bakiye olarak gir (örn. -4500).</p>
    ${a ? `<p class="muted" style="margin:0;font-size:.85rem">Güncel bakiye: <b class="num">${fmtAsset(balanceOf(a), accAsset(a))}</b>${accAsset(a) !== "TRY" ? ` ≈ ${money(valueTRY(a))}` : ""}</p>` : ""}
    ${formFoot(a)}</form>`);
}
function contactForm(c) {
  openSheet(c ? "Cariyi düzenle" : "Yeni cari", `<form class="form" id="frm" data-kind="contact" data-id="${esc(c?.id || "")}">
    <label>Ad / Unvan<input id="f-name" required value="${esc(c?.name || "")}"></label>
    <div class="f2"><label>Tür<select id="f-kind">${opt([["müşteri", "Müşteri"], ["tedarikçi", "Tedarikçi"], ["diğer", "Diğer"]], c?.kind || "müşteri")}</select></label>
    <label>Telefon<input id="f-phone" inputmode="tel" value="${esc(c?.phone || "")}"></label></div>
    <label>Not<input id="f-note" value="${esc(c?.note || "")}" placeholder="Vergi no, adres, ödeme koşulu"></label>
    ${formFoot(c)}</form>`);
}
function contactDetail(c) {
  const s = cariStats(c), open = pending().filter(p => p.contactId === c.id).sort((a, b) => a.due < b.due ? -1 : 1), tx = s.tx.slice().sort((a, b) => a.date < b.date ? 1 : -1).slice(0, 10);
  const tel = (c.phone || "").replace(/[^\d+]/g, "");
  openSheet(c.name, `<div class="form">
    <div class="f2"><div><div class="muted" style="font-size:.78rem">Açık alacak</div><div class="num pos">${money(s.r)}</div></div><div><div class="muted" style="font-size:.78rem">Açık borç</div><div class="num neg">${money(s.pp)}</div></div></div>
    ${c.phone ? `<div style="font-size:.9rem;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span class="muted">Telefon:</span> <span style="user-select:all">${esc(c.phone)}</span> <a class="btn small" href="tel:${esc(tel)}">Ara</a> <a class="btn small" href="https://wa.me/${esc(tel.replace(/^0/, "90").replace(/^\+/, ""))}" target="_blank" rel="noopener">WhatsApp</a></div>` : ""}
    <div><div class="dhead" style="padding-top:0"><span>Açık vadeler</span></div><div class="list">${open.map(planRow).join("") || `<p class="muted">Açık vade yok.</p>`}</div></div>
    <div><div class="dhead"><span>Son işlemler</span></div><div class="list">${tx.map(t => `<div class="row"><div><div class="t">${esc(catLabel(t))}</div><div class="m">${dshort(t.date)}${t.note ? " · " + esc(t.note) : ""}</div></div><div class="amt ${t.type === "gelir" ? "pos" : "neg"}">${t.type === "gelir" ? "+" : "−"}${fmtAsset(t.amount, txAsset(t))}</div></div>`).join("") || `<p class="muted">İşlem yok.</p>`}</div></div>
    <div class="foot"><button class="btn" data-plan-for="${esc(c.id)}">+ Vade ekle</button><div class="r"><button class="btn" data-edit-contact="${esc(c.id)}">Düzenle</button><button class="btn primary" data-close>Kapat</button></div></div></div>`);
}
function completeForm(p) {
  if (!S.accounts.length) { toast("Önce bir hesap ekle."); return accountForm(); }
  const c = con(p.contactId);
  openSheet(p.dir === "tahsilat" ? "Tahsilatı kaydet" : "Ödemeyi kaydet", `<form class="form" id="frm" data-kind="complete" data-id="${esc(p.id)}">
    <p style="margin:0">${esc(c ? c.name : p.category)} · <b class="num ${p.dir === "tahsilat" ? "pos" : "neg"}">${money(p.amount)}</b> · vade ${dshort(p.due)}</p>
    <div class="f2"><label>Tutar (₺)<input id="f-amount" inputmode="decimal" required value="${amtStr(p.amount)}"></label>
    <label>Tarih<input id="f-date" type="date" required value="${TODAY}"></label></div>
    <label>${p.dir === "tahsilat" ? "Hangi hesaba girdi?" : "Hangi hesaptan çıktı?"}<select id="f-acc">${accOpts(S.accounts[0].id)}</select></label>
    ${p.repeat === "aylık" ? `<p class="muted" style="margin:0;font-size:.85rem">Her ay tekrarlıyor: bir sonraki vade ${dshort(addMonths(p.due, 1))} için otomatik oluşturulacak.</p>` : ""}
    <div class="foot"><span></span><div class="r"><button type="button" class="btn" data-close>Vazgeç</button><button class="btn primary" type="submit">Kaydet</button></div></div></form>`);
}
function newMenu() {
  openSheet("Ne eklemek istiyorsun?", `<div class="form" style="grid-template-columns:repeat(auto-fill,minmax(150px,1fr))">${[["new-gelir", "Gelir", "Satış, hizmet, faiz"], ["new-gider", "Gider", "Kira, fatura, maaş"], ["new-transfer", "Transfer", "Hesaplar arası para aktarımı"], ["new-plan", "Vade", "Yaklaşan ödeme veya tahsilat"], ["new-contact", "Cari", "Müşteri veya tedarikçi"], ["new-account", "Hesap", "Banka, kredi kartı, yatırım"], ["new-cash", "Nakit", "Cüzdan, kasa, evdeki döviz/altın"], ["import-stmt", "Ekstre", "Bankadan indirilen Excel/CSV"], ["sms", "SMS", "Bankanın kart SMS'lerinden"]].map(([a, t, s]) => `<button class="acard" data-act="${a}" type="button"><b>${t}</b><span class="muted" style="font-size:.84rem">${s}</span></button>`).join("")}</div>`);
}
/* --- harcama analizi (Özet) --- */
// renk ölçeği: en yüksek pay kırmızı, sonra turuncu, amber; küçük kalemler nötr
const heat = (rank, share) => share >= 0.25 || rank === 0 ? "var(--neg)" : rank === 1 || share >= 0.15 ? "#E8710A" : rank === 2 || share >= 0.08 ? "#D9A400" : "var(--muted)";
function analysisRange(k) {
  const d = pd(TODAY), y = d.getFullYear(), m = d.getMonth(), dim = new Date(y, m + 1, 0).getDate();
  if (k === "gecen-ay") return { a: iso(new Date(y, m - 1, 1)), b: iso(new Date(y, m, 0)), pa: iso(new Date(y, m - 4, 1)), pb: iso(new Date(y, m - 1, 0)), f: 1 / 3, lbl: "Geçen ay", cmp: "önceki 3 ayın ortalaması", cmpTo: "önceki 3 ayın ortalamasına" };
  if (k === "30-gun") return { a: addDays(TODAY, -29), b: TODAY, pa: addDays(TODAY, -119), pb: addDays(TODAY, -30), f: 1 / 3, lbl: "Son 30 gün", cmp: "önceki 30 günlerin ortalaması", cmpTo: "önceki 30 günlerin ortalamasına" };
  if (k === "3-ay") return { a: iso(new Date(y, m - 2, 1)), b: TODAY, pa: iso(new Date(y, m - 5, 1)), pb: iso(new Date(y, m - 2, 0)), f: 1, lbl: "Son 3 ay", cmp: "önceki 3 ay", cmpTo: "önceki 3 aya" };
  return { a: iso(new Date(y, m, 1)), b: TODAY, pa: iso(new Date(y, m - 3, 1)), pb: iso(new Date(y, m, 0)), f: d.getDate() / dim / 3, lbl: "Bu ay", cmp: "son 3 ayın aynı dönemi", cmpTo: "son 3 ayın aynı dönemine" };
}
// Düzenli ödemeler: en az 2 farklı ayda, ayda ~1 kez, benzer tutarla tekrar eden harcama
// Havale/FAST açıklamasından okunur ad: "Borç ödemesi - HAKAN GEDİKLİ, Seyit Arslan, FAST..." → "Seyit Arslan · Borç ödemesi"
function payee(note) {
  let d = IMP.cleanDesc(note || ""); const me = IMP.up(mySurname());
  let m = d.match(/^(.*?)\s+-\s+([^,]+),\s*([^,]+),\s*(FAST|EFT|HAVALE)/i), desc = "";
  if (m) desc = m[1].trim(); else m = (d.match(/^()([^,\-]+),\s*([^,]+),\s*(FAST|EFT|HAVALE)/i));
  if (m) { const snd = m[2].trim(), rcv = m[3].trim(), who = me && IMP.up(snd).includes(me) ? rcv : snd; return who + (desc ? " · " + desc : ""); }
  return d.replace(/,?\s*(FAST|EFT)\s+Para Transferi.*$/i, "").replace(/,?\s*Ödeme Türü\s*:.*$/i, "")
    .replace(/^(GOOGLE|LINK\.COM|PAYPAL|APPLE\.COM\/BILL)\s*\*\s*/i, "").replace(/\b\d{4,}[-\d]*\b/g, "")
    .replace(/\s+(LONDON|DUBLIN|SYDNEY|SOUTH SAN FRA\w*|SAN FRANCISCO|AMSTERDAM|LUXEMBOURG|SINGAPORE)?\s*(GBR|USA|AUS|IRL|NLD|LUX|SGP|US)$/i, "").replace(/\s+/g, " ").trim();
}
const merchKey = t => IMP.learnKey(payee(t.note)).split(" ").slice(0, 2).join(" ");
const SUB_RX = /NETFLIX|SPOTIFY|YOUTUBE|GOOGLE|APPLE\.COM|ITUNES|ICLOUD|CLAUDE|ANTHROPIC|CHATGPT|OPENAI|CANVA|POE\.COM|MICROSOFT|ADOBE|DISNEY|EXXEN|BLUTV|BLU TV|AMAZON PRIME|PRIME VIDEO|TABII|GAIN|DIGITURK|D-SMART|NOTION|DROPBOX|ZOOM|LINKEDIN|WPS|CAPCUT|DUOLINGO|STORYTEL/;
const REG_CATS = ["Yazılım", "Eğlence / Abonelik", "Faturalar", "Kira", "Eğitim", "Vergi / SGK"];
function recurring(inS = () => true) {
  const g = {};
  S.txns.filter(t => t.type === "gider" && !isMove(t) && t.note && inS(t)).forEach(t => { const k = merchKey(t); if (k) (g[k] = g[k] || []).push(t); });
  const out = [];
  for (const [k, l] of Object.entries(g)) {
    l.sort((x, y) => x.date < y.date ? -1 : 1);
    const last = l[l.length - 1], months = new Set(l.map(t => monthKey(t.date)));
    if (diffDays(last.date, TODAY) > 70) continue;
    const a = l.map(txTRY).sort((x, y) => x - y), med = a[Math.floor(a.length / 2)];
    const sub = SUB_RX.test(IMP.up(last.note).replace(/İ/g, "I"));
    const monthly = months.size >= 2 && l.length <= months.size * 1.5 && l.filter(t => Math.abs(txTRY(t) - med) <= med * 0.25).length / l.length >= 0.7;
    const exact = months.size >= 3 && l.filter(t => Math.abs(txTRY(t) - med) <= med * 0.03).length >= 3;
    if (!(sub || (monthly && (REG_CATS.includes(last.category) || exact)))) continue;
    out.push({ k, med: sub ? txTRY(last) : med, n: months.size, last: last.date, cat: last.category, sub, name: payee(last.note).slice(0, 34) });
  }
  return out.sort((x, y) => y.med - x.med);
}
// Hangi hesabın ekstresi dönemin sonuna kadar gelmiyor?
function coverageGaps(a, b, SC) {
  return S.accounts.filter(ac => !SC || SC.has(ac.id)).map(ac => {
    const l = S.txns.filter(t => (t.accountId === ac.id || t.importAcc === ac.id) && t.importKey); if (l.filter(t => t.date >= addDays(b, -90)).length < 5) return null;
    const last = l.reduce((m, t) => t.date > m ? t.date : m, "");
    return last < b && diffDays(last, b) >= 5 && last >= addDays(a, -75) ? { ac, last } : null;
  }).filter(Boolean);
}
function spendingAnalysis() {
  // Varsayılan dönem "Son 30 gün": ayın başında bile tam bir aylık tablo verir (ör. 9 Ekim'de 1–9 Ekim değil, 10 Eylül–9 Ekim)
  const SC = scopeAccs(), inS = t => !SC || SC.has(t.accountId);
  const TX = spreadTx(S.txns.filter(inS)); // taksitli alışverişler aylara bölünür
  const day = pd(TODAY).getDate(), per = ["30-gun", "bu-ay", "gecen-ay", "3-ay"].includes(ui.anPeriod) ? ui.anPeriod : "30-gun", R = analysisRange(per);
  const inR = (t, a, b) => t.date >= a && t.date <= b;
  // karşılaştırma yalnızca verisi olan aylarla (ör. ekstre sadece 2 ay geriye gidiyorsa 3'e bölme)
  { const G = TX.filter(t => t.type === "gider");
    if (per === "30-gun") { const w = [0, 1, 2].filter(i => G.some(t => t.date >= addDays(TODAY, -59 - 30 * i) && t.date <= addDays(TODAY, -30 - 30 * i))).length; R.f = w ? 1 / w : 0; }
    else { const ms = new Set(G.filter(t => t.date >= R.pa && t.date <= R.pb).map(t => monthKey(t.date))).size;
      if (per === "3-ay") R.f = ms >= 3 ? 1 : 0; else R.f = ms ? (per === "bu-ay" ? day / new Date(pd(TODAY).getFullYear(), pd(TODAY).getMonth() + 1, 0).getDate() : 1) / ms : 0; } }
  const early = per === "bu-ay" && day < 15;
  const exp = TX.filter(t => t.type === "gider" && inR(t, R.a, R.b)), inc = TX.filter(t => t.type === "gelir" && inR(t, R.a, R.b));
  const prev = TX.filter(t => t.type === "gider" && inR(t, R.pa, R.pb));
  const E = sum(exp, txTRY), I = sum(inc, txTRY), PE = sum(prev, txTRY) * R.f;
  const by = {}, pby = {};
  exp.forEach(t => { const k = t.category || "Diğer gider"; (by[k] = by[k] || { v: 0, n: 0, s: {} }); by[k].v += txTRY(t); by[k].n++; if (t.sub) by[k].s[t.sub] = (by[k].s[t.sub] || 0) + txTRY(t); });
  prev.forEach(t => { const k = t.category || "Diğer gider"; pby[k] = (pby[k] || 0) + txTRY(t); });
  const arr = Object.entries(by).sort((x, y) => y[1].v - x[1].v);
  const P = [["30-gun", "Son 30 gün"], ["bu-ay", "Bu ay"], ["gecen-ay", "Geçen ay"], ["3-ay", "Son 3 ay"]];
  const nDays = diffDays(R.a, R.b) + 1, scl = scopeLabel();
  const head = `<div class="ph" style="align-items:flex-start"><div style="min-width:0"><h2>Harcama analizi</h2>
      <p><b>${esc(scl)}</b> · ${R.lbl}: <b>${dshort(R.a)} – ${dshort(R.b)}</b> (${nDays} gün)</p></div>
    <div style="display:grid;gap:6px;justify-items:end;max-width:100%">${scopeSelect()}
    <div class="seg" role="group" aria-label="Analiz dönemi">${P.map(([k, l]) => `<button type="button" data-an="${k}" aria-pressed="${per === k}">${l}</button>`).join("")}</div></div></div>
    ${SC && !SC.size ? `<div class="notice warn" style="margin:0 0 10px"><span>${ui.anScope === "fav" ? "Henüz favori hesabın yok. Hesaplar'da kartların üstündeki ☆ işaretine dokun." : "Seçili hesap bulunamadı."}</span><button class="btn small" data-an-scope="all">Tüm hesaplar</button></div>` : ""}
    <div class="grid g-kpi" style="grid-template-columns:repeat(auto-fit,minmax(140px,1fr));margin-bottom:10px">
      <div class="kpi" style="padding:4px 0"><div class="lbl">Gider</div><div class="val neg">${money0(E)}</div><div class="sub">${exp.length} işlem${PE > 0 ? ` · <span class="${E > PE * 1.1 ? "neg" : E < PE * 0.9 ? "pos" : "muted"}">${E >= PE ? "▲" : "▼"} %${Math.abs(Math.round((E - PE) / PE * 100))}</span>` : ""}</div></div>
      <div class="kpi" style="padding:4px 0"><div class="lbl">${per === "bu-ay" || per === "3-ay" ? "Karşılaştırma" : "Normal dönem"}</div><div class="val">${PE > 0 ? money0(PE) : "—"}</div><div class="sub">${PE > 0 ? esc(R.cmp) : "önceki veri yok"}</div></div>
      <div class="kpi" style="padding:4px 0"><div class="lbl">Gelir</div><div class="val pos">${money0(I)}</div><div class="sub">${inc.length} işlem · transferler hariç</div></div>
      <div class="kpi" style="padding:4px 0"><div class="lbl">Günlük ortalama</div><div class="val">${money0(E / nDays)}</div><div class="sub">aylık hızı ≈ ${money0(E / nDays * 30)}</div></div></div>`;
  if (!arr.length) return `<section class="panel" id="anPanel">${head}<p class="muted" style="margin:0">Bu dönemde ${SC ? "seçili hesaplarda " : ""}gider yok. Ekstreni içe aktarınca harcamaların burada kategori kategori incelenir.</p></section>`;
  // uyarılar
  const W = [], [tk, tv] = arr.find(([k]) => !/^Diğer/.test(k)) || arr[0], ts = tv.v / E;
  const unc0 = by["Diğer gider"]; if (unc0 && unc0.v / E >= 0.3) W.push({ l: "warn", t: `<b>Harcamaların %${Math.round(unc0.v / E * 100)} kadarı tanınamadı ("Diğer gider").</b> Analiz bu yüzden eksik; İşlemler'de bu kayıtlara kategori verirsen uygulama sonrakileri hatırlar.` });
  W.push({ l: ts >= 0.3 ? "neg" : "warn", t: `<b>${per === "bu-ay" ? `Bu ay (ilk ${day} gün) en çok` : "En çok"} harcama: ${esc(tk)}</b> · ${money(tv.v)} · toplam gider içindeki payı <b>%${Math.round(ts * 100)}</b> (${tv.n} işlem).${ts >= 0.3 ? " Harcamalarının yaklaşık üçte biri tek kalemde; bu kategori için aylık üst sınır belirlemeyi düşün." : ""}` });
  const gaps = per !== "3-ay" ? coverageGaps(R.a, R.b, SC) : [];
  if (gaps.length) W.unshift({ l: "warn", t: `<b>Bu dönemin verisi eksik.</b> ${gaps.slice(0, 3).map(g => `${esc(accName(g.ac))} (son hareket ${dshort(g.last)})`).join(", ")}${gaps.length > 3 ? ` ve ${gaps.length - 3} hesap daha` : ""}. Bu hesapların yeni ekstresini yükleyince analiz tamamlanır.` });
  if (per === "bu-ay" && day >= 7) { const dim = new Date(pd(TODAY).getFullYear(), pd(TODAY).getMonth() + 1, 0).getDate(), proj = E / day * dim, avg = R.f ? PE / (day / dim) : 0;
    W.push({ l: avg && proj > avg * 1.15 ? "neg" : "warn", t: `<b>Ay sonu tahmini: ${money0(proj)}</b> (günde ortalama ${money0(E / day)}).${avg ? ` Son aylarda bir ay ortalama ${money0(avg)}; ${proj > avg ? `bu hızla <b>${money0(proj - avg)} fazla</b> harcayacaksın.` : `bu hızla ${money0(avg - proj)} daha az harcayacaksın.`}` : ""}` }); }
  { const fq = {}; exp.forEach(t => { const k = merchKey(t); if (k) { (fq[k] = fq[k] || { n: 0, v: 0, d: payee(t.note) }); fq[k].n++; fq[k].v += txTRY(t); } });
    const f = Object.values(fq).sort((x, y) => y.n - x.n)[0]; if (f && f.n >= 4) W.push({ l: "warn", t: `<b>En sık gittiğin yer: ${esc(f.d.slice(0, 40))}</b> · ${f.n} kez, toplam ${money0(f.v)} (ortalama ${money0(f.v / f.n)}). Küçük ama sık harcamalar ayın sonunda büyük toplam ediyor.` }); }
  const movIn = sum(S.txns.filter(t => isMove(t) && t.type === "gelir" && inS(t) && inR(t, R.a, R.b)), txTRY);
  if (early || (SC && SC.size)) {} else if (E > I && movIn >= E - I) W.push({ l: "warn", t: `<b>Gelirin eksik görünüyor.</b> Bu dönem harcaman ${money(E)}, kayıtlı gelirin ${money(I)}; paranın çoğu kendi hesaplarından aktarılmış (${money(movIn)}). Maaşın yattığı hesabın ekstresini de yüklersen gelir-gider dengesi doğru hesaplanır.` });
  else if (I > 0 && E > I) W.push({ l: "neg", t: `<b>Gider geliri aştı.</b> ${money(E - I)} açık var; bu dönem kazandığından fazlasını harcadın.` });
  else if (I > 0 && E / I >= 0.85) W.push({ l: "warn", t: `<b>Gelirinin %${Math.round(E / I * 100)} kadarını harcadın.</b> Kenara kalan: ${money(I - E)}.` });
  arr.map(([k, o]) => { const base = (pby[k] || 0) * R.f; return { k, v: o.v, base, ch: base > 0 ? (o.v - base) / base : null }; })
    .filter(x => !early && x.ch != null && x.ch >= 0.3 && x.v - x.base >= 300).sort((x, y) => (y.v - y.base) - (x.v - x.base)).slice(0, 2)
    .forEach(x => W.push({ l: x.ch >= 0.6 ? "neg" : "warn", t: `<b>${esc(x.k)} harcaman arttı:</b> ${R.cmp} ${money(x.base)} iken şimdi ${money(x.v)} (<b>+%${Math.round(x.ch * 100)}</b>).` }));
  arr.filter(([k, o]) => !early && R.f > 0 && !pby[k] && o.v >= Math.max(500, E * 0.08)).slice(0, 1).forEach(([k, o]) => W.push({ l: "warn", t: `<b>Yeni kalem: ${esc(k)}</b> · ${money(o.v)}. Önceki dönemde bu kategoride harcama yoktu.` }));
  arr.map(([k, o]) => ({ k, v: o.v, base: (pby[k] || 0) * R.f })).filter(x => !early && x.base >= 500 && x.v <= x.base * 0.7).slice(0, 1)
    .forEach(x => W.push({ l: "pos", t: `<b>${esc(x.k)} azaldı:</b> ${R.cmpTo} göre %${Math.round((1 - x.v / x.base) * 100)} daha az harcadın.` }));
  const uncategorized = by["Diğer gider"]; if (uncategorized && uncategorized.v / E >= 0.1 && uncategorized.v / E < 0.3) W.push({ l: "warn", t: `<b>Harcamaların %${Math.round(uncategorized.v / E * 100)} kadarı "Diğer gider" kategorisinde.</b> İşlemler'den bunlara kategori verirsen analiz netleşir.` });
  // en çok harcanan yerler
  const pl = {}; exp.filter(t => t.category !== "Diğer gider" || t.note).forEach(t => { const k = t.note ? merchKey(t) : (con(t.contactId)?.name || ""); if (!k) return; (pl[k] = pl[k] || { n: 0, v: 0, d: t.note ? payee(t.note) : k }); pl[k].n++; pl[k].v += txTRY(t); });
  const places = Object.entries(pl).sort((x, y) => y[1].v - x[1].v).slice(0, 5).map(([k, o]) => [o.d.slice(0, 40), o]);
  // halka grafik
  const R0 = 64, C = 2 * Math.PI * R0; let off = 0;
  const top6 = arr.slice(0, 6), restV = E - sum(top6, x => x[1].v);
  const seg = (v, col, title) => { const len = v / E * C, s = `<circle r="${R0}" cx="80" cy="80" fill="none" stroke="${col}" stroke-width="24" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 80 80)"><title>${esc(title)}</title></circle>`; off += len; return s; };
  const donut = `<svg viewBox="0 0 160 160" style="width:170px;max-width:100%;height:auto;flex:none" role="img" aria-label="Harcamaların kategori dağılımı">
    ${top6.map(([k, o], i) => seg(o.v, heat(i, o.v / E), `${k}: ${money(o.v)}`)).join("")}${restV > 0.5 ? seg(restV, "var(--line)", `Diğer: ${money(restV)}`) : ""}
    <text x="80" y="76" text-anchor="middle" style="fill:var(--muted);font:10px var(--f-body)">toplam gider</text><text x="80" y="95" text-anchor="middle" style="fill:var(--ink);font:600 14px var(--f-num)">${esc(money0(E))}</text></svg>`;
  const mx = arr[0][1].v;
  const rows = arr.map(([k, o], i) => { const sh = o.v / E, col = heat(i, sh), base = early ? 0 : (pby[k] || 0) * R.f, ch = base > 0 ? (o.v - base) / base : null;
    const subs = Object.entries(o.s).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([s, v]) => `${esc(s)} ${money0(v)}`).join(" · ");
    return `<div style="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 10px;padding:9px 0;border-top:1px solid var(--line)">
      <div style="min-width:0"><span aria-hidden="true" style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${col};margin-right:7px"></span><b ${i === 0 ? `style="color:${col}"` : ""}>${esc(k)}</b>${i === 0 ? ` <span class="pill neg" style="font-size:.66rem">en yüksek</span>` : sh >= 0.25 ? ` <span class="pill neg" style="font-size:.66rem">yüksek pay</span>` : ""}</div>
      <div class="num" style="text-align:right;${i < 3 ? `color:${col};font-weight:600` : ""}">${money(o.v)}</div>
      <div style="grid-column:1/-1;height:8px;background:var(--surface-2);border-radius:4px;overflow:hidden"><div style="width:${(o.v / mx * 100).toFixed(1)}%;height:100%;background:${col}"></div></div>
      <div class="muted" style="font-size:.78rem;min-width:0">%${Math.round(sh * 100)} · ${o.n} işlem${subs ? " · " + subs : ""}</div>
      <div style="font-size:.78rem;text-align:right;white-space:nowrap">${ch == null ? `<span class="muted">${pby[k] || !R.f || early ? "" : "yeni"}</span>` : `<span class="${ch > 0.1 ? "neg" : ch < -0.1 ? "pos" : "muted"}">${ch >= 0 ? "▲" : "▼"} %${Math.abs(Math.round(ch * 100))}</span>`}</div></div>`; }).join("");
  const wcol = l => l === "neg" ? "background:var(--neg-soft);border-left:3px solid var(--neg)" : l === "pos" ? "background:var(--pos-soft);border-left:3px solid var(--pos)" : "background:var(--warn-soft);border-left:3px solid var(--warn)";
  // hesaplara göre: hangi hesaptan ne kadar, en çok hangi kategoriye
  const byAcc = {}; exp.forEach(t => { const o = byAcc[t.accountId] = byAcc[t.accountId] || { v: 0, n: 0, c: {} }; o.v += txTRY(t); o.n++; const k = t.category || "Diğer gider"; o.c[k] = (o.c[k] || 0) + txTRY(t); });
  const accRows = Object.entries(byAcc).filter(([id]) => acc(id)).sort((x, y) => y[1].v - x[1].v);
  const accHtml = accRows.length > 1 || !SC ? `<div style="margin-top:14px"><div class="dhead" style="padding-top:0"><span>Hesaplara göre · en çok hangi kategoriye</span><span>dokun: o hesabı incele</span></div>
    ${accRows.map(([id, o]) => { const a = acc(id), cs = Object.entries(o.c).sort((x, y) => y[1] - x[1]), top = cs.find(([k]) => !/^Diğer/.test(k)) || cs[0];
      return `<div class="row click" data-an-scope="${esc(id)}" style="padding:9px 2px;display:block"><div style="display:flex;justify-content:space-between;gap:10px"><span class="t" style="min-width:0">${a.fav ? "⭐ " : ""}${esc(accName(a))}</span><b class="num neg">${money(o.v)}</b></div>
        <div style="height:6px;background:var(--surface-2);border-radius:3px;overflow:hidden;margin:5px 0"><div style="width:${(o.v / accRows[0][1].v * 100).toFixed(1)}%;height:100%;background:var(--neg);opacity:.75"></div></div>
        <div class="m">%${Math.round(o.v / E * 100)} · ${o.n} işlem · en çok <b style="color:var(--ink)">${esc(top[0])}</b> ${money0(top[1])} (%${Math.round(top[1] / o.v * 100)})${cs.length > 1 ? " · " + cs.filter(c => c !== top).slice(0, 2).map(([k, v]) => `${esc(k)} ${money0(v)}`).join(" · ") : ""}</div></div>`; }).join("")}</div>` : "";
  return `<section class="panel" id="anPanel">${head}
    <div style="display:flex;gap:18px;flex-wrap:wrap;align-items:center">${donut}
      <div style="flex:1 1 280px;min-width:0;display:grid;gap:8px">${W.map(w => `<div style="${wcol(w.l)};border-radius:8px;padding:9px 12px;font-size:.9rem">${w.t}</div>`).join("")}</div></div>
    <div class="grid" style="margin-top:14px;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))">
      <div style="min-width:0"><div class="dhead" style="padding-top:0"><span>Kategoriler · yüksekten düşüğe</span><span>${per === "3-ay" ? "önceki 3 aya göre" : "ortalamaya göre"}</span></div>${rows}</div>
      <div style="min-width:0"><div class="dhead" style="padding-top:0"><span>En çok harcanan yerler</span></div>
        ${places.map(([k, o], i) => `<div class="row" style="padding:9px 2px"><div><div class="t" ${i === 0 ? 'style="color:var(--neg)"' : ""}>${esc(k)}</div><div class="m">${o.n} işlem · ortalama ${money0(o.v / o.n)}</div></div><div class="amt ${i === 0 ? "neg" : ""}">${money(o.v)}</div></div>`).join("") || `<p class="muted">Açıklaması olan işlem yok.</p>`}
        <p class="small-note">Bir harcamanın kategorisi yanlışsa İşlemler'de kayda dokunup düzelt; ekstreden gelen benzer kayıtlar bundan sonra o kategoriye düşer.</p></div>
    </div>
    ${(() => {
      const big = exp.slice().sort((x, y) => txTRY(y) - txTRY(x)).slice(0, 5);
      const subs = recurring(inS), subT = sum(subs, x => x.med);
      const un = {}; exp.filter(t => t.category === "Diğer gider").forEach(t => { const k = IMP.learnKey(t.note || "") || "(açıklamasız)"; (un[k] = un[k] || { n: 0, v: 0, d: payee(t.note) }); un[k].n++; un[k].v += txTRY(t); });
      const unl = Object.entries(un).sort((x, y) => y[1].v - x[1].v).slice(0, 6);
      const col = (title, sub, body) => `<div style="min-width:0"><div class="dhead" style="padding-top:0"><span>${title}</span>${sub ? `<span>${sub}</span>` : ""}</div>${body}</div>`;
      return `<div class="grid" style="margin-top:14px;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr))">
        ${col("En büyük harcamalar", "", big.map(t => `<div class="row click" data-edit-txn="${esc(t.instOf || t.id)}" style="padding:8px 2px"><div style="min-width:0"><div class="t" style="font-size:.9rem">${esc(payee(t.note) || catLabel(t))}</div><div class="m">${dshort(t.date)} · ${esc(catLabel(t))}${t.instK ? ` · ${t.instK}/${instN(t)}. taksit` : ""}</div></div><div class="amt neg">${money(txTRY(t))}</div></div>`).join(""))}
        ${col("Düzenli ödemeler", subs.length ? `aylık ≈ ${money0(subT)}` : "", subs.length ? subs.slice(0, 8).map(x => `<div class="row" style="padding:8px 2px"><div style="min-width:0"><div class="t" style="font-size:.9rem">${esc(x.name)}</div><div class="m">${x.sub ? `<span class="pill acc">abonelik</span> ` : ""}${esc(x.cat || "")} · ${x.n > 1 ? x.n + " aydır" : "aylık"} · son ${dshort(x.last)}</div></div><div class="amt">${money(x.med)}</div></div>`).join("") + `<p class="small-note">Her ay benzer tutarla tekrar eden ödemeler (abonelik, fatura). Kullanmadığın varsa iptal etmek yıllık ${money0(subT * 12)} içinde tasarruf demek.</p>` : `<p class="muted" style="font-size:.88rem">En az 2 ay tekrar eden ödeme bulunamadı.</p>`)}
        ${unl.length ? col("Tanınmayan harcamalar", "kategori seç", unl.map(([k, o]) => `<div class="row" style="padding:8px 2px;display:block"><div style="display:flex;justify-content:space-between;gap:8px"><span class="t" style="font-size:.88rem;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(o.d || k)}</span><span class="num neg" style="font-size:.88rem">${money0(o.v)}</span></div>
          <div style="display:flex;gap:8px;align-items:center;margin-top:4px"><span class="m" style="white-space:nowrap">${o.n} işlem</span><select class="an-uncat" data-key="${esc(k)}" style="padding:3px 6px;font-size:.8rem;width:auto;max-width:100%"><option value="">Kategori seç…</option>${impCatOptions("gider", "").replace(/ selected/g, "").replace(/<option value="Diğer gider"[^>]*>[^<]*<\/option>/, "")}</select></div></div>`).join("") + `<p class="small-note">Seçtiğin kategori bu açıklamaya sahip tüm kayıtlara ve sonraki ekstrelere uygulanır.</p>`) : ""}
      </div>`;
    })()}
    ${accHtml}
  </section>`;
}
/* --- Özet filtresi: hangi hesaplar analiz edilsin --- */
function scopeAccs(sc = ui.anScope || "all") {
  if (sc === "all") return null;
  if (sc === "fav") return new Set(S.accounts.filter(a => a.fav).map(a => a.id));
  if (sc === "sel") return new Set((ui.anSel || []).filter(id => acc(id)));
  if (sc.startsWith("g:")) return new Set(S.accounts.filter(a => groupOf(a) === sc.slice(2)).map(a => a.id));
  return new Set(acc(sc) ? [sc] : []);
}
function scopeLabel(sc = ui.anScope || "all") {
  if (sc === "all") return "Tüm hesaplar";
  if (sc === "fav") return `⭐ Favoriler (${S.accounts.filter(a => a.fav).length} hesap)`;
  if (sc === "sel") { const l = (ui.anSel || []).map(acc).filter(Boolean); return l.length <= 2 ? l.map(accName).join(" + ") : `${l.length} seçili hesap`; }
  if (sc.startsWith("g:")) return sc.slice(2) + " · tüm hesaplar";
  const a = acc(sc); return a ? accName(a) : "Tüm hesaplar";
}
function setScope(sc) { ui.anScope = sc || "all"; ls.set("kd-anscope", ui.anScope); }
function scopeSelect() {
  const sc = ui.anScope || "all", o = (v, l) => `<option value="${esc(v)}" ${sc === v ? "selected" : ""}>${esc(l)}</option>`;
  return `<select id="an-scope" aria-label="Hangi hesaplar" style="width:auto;max-width:100%;padding:5px 8px;font-size:.86rem">${o("all", "Tüm hesaplar")}${o("fav", `⭐ Favoriler (${S.accounts.filter(a => a.fav).length})`)}${o("sel", sc === "sel" ? scopeLabel("sel") + " · değiştir…" : "Hesap seç (birden çok)…")}
    ${accountGroups().map(g => `<optgroup label="${esc(g.name)}">${g.list.length > 1 ? o("g:" + g.name, g.name + " · tümü") : ""}${g.list.map(a => o(a.id, (a.fav ? "⭐ " : "") + a.name)).join("")}</optgroup>`).join("")}</select>`;
}
function scopePicker() {
  const cur = new Set(ui.anScope === "sel" ? ui.anSel : [...(scopeAccs() || [])]);
  openSheet("Analiz edilecek hesaplar", `<div class="form">
    ${accountGroups().map(g => `<div><b style="font-size:.9rem">${esc(g.name)}</b>${g.list.map(a => `<label style="display:flex;gap:8px;align-items:center;color:var(--ink);padding:5px 0"><input type="checkbox" class="sc-sel" value="${esc(a.id)}" style="width:auto" ${cur.has(a.id) ? "checked" : ""}> ${a.fav ? "⭐ " : ""}${esc(a.name)} <span class="muted" style="font-size:.8rem">${esc(kindLabel(a.kind))}</span></label>`).join("")}</div>`).join("")}
    <div class="foot"><span></span><div class="r"><button type="button" class="btn" data-close>Vazgeç</button><button type="button" class="btn primary" data-act="an-sel-apply">Uygula</button></div></div></div>`);
  const s = $("#an-scope"); if (s) s.value = ui.anScope || "all";
}

/* --- Hesaplar: favoriler ve hesap detayı --- */
function favPanel() {
  const f = S.accounts.filter(a => a.fav);
  if (!f.length) return `<section class="panel" style="padding:12px 16px"><p class="muted" style="margin:0;font-size:.88rem">⭐ <b>Favoriler:</b> En çok kullandığın hesap ve kartları burada toplamak için kartların sağ üstündeki <b>☆</b> işaretine dokun. Özet'teki analizi de yalnızca favorilere göre filtreleyebilirsin.</p></section>`;
  const tot = sum(f.filter(a => !a.excl), valueTRY);
  return `<section class="panel" style="border-left:3px solid #D9A400"><div class="ph"><div><h2>⭐ Favoriler</h2><p>${f.length} hesap · net ${money(tot)}</p></div>
    <button class="btn small" data-an-scope="fav">Favorilerin harcama analizi</button></div>
    <div class="cards">${f.map(accCard).join("")}</div></section>`;
}
function accountDetail(a) {
  const per = ui.accPer || "30-gun", R = per === "tumu" ? { a: "0000-01-01", b: "9999-12-31", lbl: "Tüm zamanlar" } : analysisRange(per);
  const amtIn = t => t.type === "transfer" && t.toAccountId === a.id ? (t.toAmount ?? t.amount) : t.amount;
  const sg = t => t.type === "gelir" ? 1 : t.type === "gider" ? -1 : t.toAccountId === a.id ? 1 : -1;
  let rows = S.txns.filter(t => (t.accountId === a.id || t.toAccountId === a.id) && t.date >= R.a && t.date <= R.b);
  const per0 = rows;
  if (ui.accType === "giris") rows = rows.filter(t => sg(t) > 0); else if (ui.accType === "cikis") rows = rows.filter(t => sg(t) < 0);
  const q = (ui.accQ || "").toLocaleLowerCase("tr");
  if (q) rows = rows.filter(t => [catLabel(t), t.note, txLabel(t), String(t.amount)].join(" ").toLocaleLowerCase("tr").includes(q));
  rows.sort((x, y) => x.date < y.date ? 1 : x.date > y.date ? -1 : 0);
  const code = accAsset(a), inn = sum(per0.filter(t => sg(t) > 0), amtIn), out = sum(per0.filter(t => sg(t) < 0), amtIn);
  const exp = spreadTx(per0.filter(t => t.type === "gider" && t.accountId === a.id)).filter(t => t.date >= R.a && t.date <= R.b), E = sum(exp, txTRY);
  const top = (() => { const m = {}; exp.forEach(t => { const k = t.category || "Diğer gider"; m[k] = (m[k] || 0) + txTRY(t); }); return Object.entries(m).sort((x, y) => y[1] - x[1]); })();
  const P = [["30-gun", "30 gün"], ["bu-ay", "Bu ay"], ["gecen-ay", "Geçen ay"], ["3-ay", "3 ay"], ["tumu", "Tümü"]];
  let h = "", cur = "";
  for (const t of rows.slice(0, 250)) {
    const m = monthKey(t.date);
    if (m !== cur) { cur = m; const net = sum(rows.filter(x => monthKey(x.date) === m), x => sg(x) * amtIn(x)); h += `<div class="dhead"><span>${mfmtL.format(pd(m + "-01"))}</span><span class="num ${net < 0 ? "neg" : "pos"}">${code === "TRY" ? signed(net) : fmtAsset(net, code)}</span></div>`; }
    const s = sg(t), other = t.type === "transfer" ? acc(t.accountId === a.id ? t.toAccountId : t.accountId) : null;
    h += `<div class="row click" data-edit-txn="${esc(t.id)}"><div style="min-width:0"><div class="t">${esc(t.type === "transfer" ? (s > 0 ? "← " : "→ ") + (other ? accName(other) : "?") : txLabel(t))}</div>
      <div class="m">${dshort(t.date)} · ${esc(t.type === "transfer" ? "Transfer" : catLabel(t))}${t.fx ? ` · <span class="pill acc">${esc(fmtAsset(t.fx.amt, t.fx.cur))}</span>` : ""}${instN(t) ? ` · <span class="pill acc">${instN(t)} taksit</span>` : ""}${isMove(t) ? ` · <span class="pill">analiz dışı</span>` : ""}</div></div>
      <div class="amt ${s > 0 ? "pos" : "neg"}">${s > 0 ? "+" : "−"}${fmtAsset(amtIn(t), t.type === "transfer" && t.toAccountId === a.id ? code : txAsset(t))}</div></div>`;
  }
  return `<section class="panel" id="accDetail"><div class="ph" style="align-items:flex-start"><div style="min-width:0">
      <button class="btn ghost small" data-act="acc-back" style="padding:0 0 6px">← Hesaplar</button>
      <h2>${esc(accName(a))} <button type="button" class="star" data-fav="${esc(a.id)}" aria-pressed="${!!a.fav}" title="${a.fav ? "Favorilerden çıkar" : "Favorilere ekle"}">${a.fav ? "★" : "☆"}</button></h2>
      <p>${esc(kindLabel(a.kind))} · bakiye <b class="num ${balanceOf(a) < 0 ? "neg" : ""}">${fmtAsset(balanceOf(a), code)}</b>${code !== "TRY" ? ` ≈ ${money(valueTRY(a))}` : ""}</p></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">${isCredit(a) ? `<button class="btn primary" data-card-pay="${esc(a.id)}">💳 Borç öde</button>` : ""}<button class="btn" data-edit-account="${esc(a.id)}">Düzenle</button><button class="btn" data-act="import-stmt" data-acc="${esc(a.id)}">⇣ Ekstre</button><button class="btn primary" data-act="new-txn">+ İşlem</button></div></div>
    ${limitInfo(a) ? `<div style="margin-bottom:12px">${cardSummaryHtml(a)}</div>` : ""}
    <div class="seg" role="group" aria-label="Dönem" style="margin-bottom:10px">${P.map(([k, l]) => `<button type="button" data-acc-per="${k}" aria-pressed="${per === k}">${l}</button>`).join("")}</div>
    <p class="muted" style="margin:0 0 8px;font-size:.84rem">${R.lbl}${per !== "tumu" ? `: ${dshort(R.a)} – ${dshort(R.b)}` : ""}</p>
    <div class="grid g-kpi" style="grid-template-columns:repeat(auto-fit,minmax(130px,1fr));margin-bottom:8px">
      <div class="kpi" style="padding:4px 0"><div class="lbl">Giriş</div><div class="val pos">${fmtAsset(inn, code)}</div><div class="sub">${per0.filter(t => sg(t) > 0).length} işlem</div></div>
      <div class="kpi" style="padding:4px 0"><div class="lbl">Çıkış</div><div class="val neg">${fmtAsset(out, code)}</div><div class="sub">${per0.filter(t => sg(t) < 0).length} işlem</div></div>
      <div class="kpi" style="padding:4px 0"><div class="lbl">Harcama (gider)</div><div class="val">${money0(E)}</div><div class="sub">${top.length ? `en çok ${esc(top.find(([k]) => !/^Diğer/.test(k))?.[0] || top[0][0])}` : "gider yok"}</div></div></div>
    ${exp.length ? `<details open style="margin-bottom:6px"><summary style="cursor:pointer;font-weight:600;font-size:.92rem;padding:4px 0">Bu hesapta en çok hangi kategoriye harcandı</summary>${catBars(exp, "var(--neg)")}</details>
      <button class="btn small" data-an-scope="${esc(a.id)}" style="margin:0 0 10px">Bu hesabın detaylı harcama analizi (Özet) ›</button>` : ""}
    <div class="filters"><input id="accq" type="search" placeholder="Bu hesapta ara: açıklama, kategori, tutar" value="${esc(ui.accQ || "")}" aria-label="Hesapta ara">
      <div class="seg" role="group" aria-label="Yön">${[["", "Tümü"], ["giris", "Giriş"], ["cikis", "Çıkış"]].map(([k, l]) => `<button type="button" data-acc-type="${k}" aria-pressed="${(ui.accType || "") === k}">${l}</button>`).join("")}</div></div>
    <div class="list">${h || `<p class="muted" style="padding:14px 4px">Bu dönemde işlem yok.${per !== "tumu" ? ` <button class="btn ghost small" data-acc-per="tumu">Tüm zamanları göster</button>` : ""}</p>`}</div>
    ${rows.length > 250 ? `<p class="small-note">İlk 250 işlem gösteriliyor; aramayla daralt.</p>` : ""}</section>`;
}


/* ---------- sabit giderler (faturalar) ---------- */
// Tanımlar meta belgesinde (users/{uid}.bills) tutulur; ödemeler normal gider işlemleridir (billId + billMonth) ya da ekstreden otomatik bulunur.
const BILL_PRESETS = [
  ["Elektrik", "Faturalar", "Elektrik", "ENERJISA|CK ENERJI|ELEKTRIK|BEDAS|AYEDAS|EPSAS|UEDAS|SEDAS|YEDAS|TOROSLAR|DICLE|CAMLIBEL|KCETAS|ENERJI"],
  ["Doğalgaz", "Faturalar", "Doğalgaz", "DOGALGAZ|IGDAS|BASKENT ?GAZ|BASKENTGAZ|IZMIRGAZ|ESGAZ|GAZDAS|AKSA"],
  ["Su", "Faturalar", "Su", "ASKI|ISKI|IZSU|BUSKI|SU IDARESI|SU FATURA"],
  ["İnternet", "Faturalar", "İnternet", "TURKNET|TURK NET|SUPERONLINE|TTNET|TURK TELEKOM|VODAFONE NET|MILLENI"],
  ["Telefon", "Faturalar", "Telefon", "TURKCELL|VODAFONE|TT MOBIL"],
  ["Kira", "Kira", "", "KIRA"],
  ["Aidat", "Faturalar", "", "AIDAT|YONETIM"],
  ["Kredi taksiti", "Banka masrafı", "", "KREDI TAKSIT|TAKSIT TAHSIL"]
];
const billsArr = () => { if (HIDING) return []; if (live()) return (meta.bills || []).slice(); try { return JSON.parse(ls.get("kd-bills") || "[]"); } catch (e) { return []; } };
function saveBills(arr) {
  if (live()) { meta.bills = arr; fb.fs.setDoc(metaRef(), { bills: clean(arr) }, { merge: true }).catch(e => toast(failMsg(e))); Drive.dirty(); }
  else ls.set("kd-bills", JSON.stringify(arr));
  render(); syncReminders();
}
const mAdd = (m, n) => { const d = new Date(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1); return iso(d).slice(0, 7); };
const mDiff = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7));
function billDueIn(b, m) { // bu ay ödenecek mi?
  if (b.active === false) return false;
  if (b.start && m < b.start) return false;
  if (b.freq === "yıllık") return +m.slice(5, 7) === (+b.month || 1);
  if (b.freq === "2ay") return mDiff(b.start || m, m) % 2 === 0;
  return true;
}
const billDue = (b, m) => { const dim = new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate(); return `${m}-${p2(Math.min(+b.day || 1, dim))}`; };
const billRx = b => { try { return b.match ? new RegExp(b.match, "i") : null; } catch (e) { return null; } };
function billPayment(b, m) { // ödeme: bağlanmış işlem ya da ekstreden bulunan
  const linked = S.txns.find(t => t.billId === b.id && t.billMonth === m); if (linked) return { t: linked, auto: false };
  const rx = billRx(b), due = billDue(b, m), lo = b.freq === "aylık" || !b.freq ? m + "-01" : addDays(due, -31), hi = b.freq === "aylık" || !b.freq ? billDue({ day: 31 }, m) : addDays(due, 31);
  const c = S.txns.filter(t => t.type === "gider" && !t.billId && !isMove(t) && t.date >= lo && t.date <= hi &&
    ((rx && rx.test(IMP.normText(t.note || ""))) || (b.sub && t.sub === b.sub && t.category === b.cat)));
  if (!c.length) return null;
  c.sort((x, y) => Math.abs(diffDays(x.date, due)) - Math.abs(diffDays(y.date, due)));
  return { t: c[0], auto: true };
}
function billExpected(b, m) {
  if (b.noEst) return 0; // "borç yok / tutar tahmin etme"
  if (+b.amount > 0) return +b.amount;
  for (let i = 1; i <= 6; i++) { const p = billPayment(b, mAdd(m, -i)); if (p) return p.t.amount; }
  return 0;
}
function billRows(m) {
  return billsArr().filter(b => billDueIn(b, m)).map(b => {
    const pay = billPayment(b, m), due = billDue(b, m), exp = billExpected(b, m);
    const st = pay ? "paid" : due >= TODAY ? "wait" : b.noEst ? "none" : due >= addDays(TODAY, -45) && m >= (b.created || "").slice(0, 7) ? "late" : "none"; // çok eski aylarda kayıt yoksa gecikme sayma
    return { b, m, pay, due, exp, st, left: diffDays(TODAY, due) };
  }).sort((x, y) => (x.st === "paid") - (y.st === "paid") || (x.due < y.due ? -1 : 1));
}
function defaultPayAcc() { // son 60 günde en çok gider yapılan TL hesabı
  const c = {}; S.txns.filter(t => t.type === "gider" && t.date >= addDays(TODAY, -60) && accAsset(acc(t.accountId)) === "TRY").forEach(t => { c[t.accountId] = (c[t.accountId] || 0) + 1; });
  return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || (S.accounts.find(a => accAsset(a) === "TRY") || S.accounts[0])?.id;
}
const billIcon = n => ({ "Elektrik": "⚡", "Doğalgaz": "🔥", "Su": "💧", "İnternet": "🌐", "Telefon": "📱", "Kira": "🏠", "Aidat": "🏢", "Kredi taksiti": "🏦" })[n] || "🧾";
function calUrl(b) {
  const m = TODAY.slice(0, 7), d0 = billDue(b, billDueIn(b, m) && billDue(b, m) >= TODAY ? m : mAdd(m, b.freq === "yıllık" ? 0 : 1)).replace(/-/g, ""), d1 = addDays(billDue(b, m), 1).replace(/-/g, "");
  const rr = b.freq === "yıllık" ? "RRULE:FREQ=YEARLY" : b.freq === "2ay" ? `RRULE:FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=${b.day}` : `RRULE:FREQ=MONTHLY;BYMONTHDAY=${b.day}`;
  return "https://calendar.google.com/calendar/render?action=TEMPLATE&text=" + encodeURIComponent(`${b.name} son ödeme`) + "&dates=" + d0 + "/" + addDays(`${d0.slice(0, 4)}-${d0.slice(4, 6)}-${d0.slice(6)}`, 1).replace(/-/g, "") + "&details=" + encodeURIComponent("Kasa Defteri hatırlatması" + (+b.amount ? ` · tahmini ${money(b.amount)}` : "")) + "&recur=" + encodeURIComponent(rr);
}
function viewGiderler() {
  const m = ui.billMonth || TODAY.slice(0, 7), rows = billRows(m), all = billsArr();
  const tot = sum(rows, r => r.pay ? r.pay.t.amount : r.exp), paid = sum(rows.filter(r => r.pay), r => r.pay.t.amount), left = sum(rows.filter(r => !r.pay && r.st !== "none"), r => r.exp), late = rows.filter(r => r.st === "late").length;
  const used = new Set(all.map(b => b.name));
  const nperm = "Notification" in window ? Notification.permission : "yok";
  const row = r => { const b = r.b, a = acc((r.pay && r.pay.t.accountId) || b.accountId);
    const pill = r.st === "none" ? `<span class="pill">kayıt yok</span>` : r.st === "paid" ? `<span class="pill pos">Ödendi${r.pay.auto ? " · ekstreden" : ""}</span>` : r.st === "late" ? `<span class="pill neg">${-r.left} gün gecikti</span>` : `<span class="pill ${r.left <= (+b.remind || 3) ? "warn" : ""}">${r.left === 0 ? "Bugün" : r.left + " gün kaldı"}</span>`;
    return `<div class="row" style="align-items:center">
      <div class="click" data-bill-edit="${esc(b.id)}" style="cursor:pointer;min-width:0;display:flex;gap:10px;align-items:center"><span style="font-size:1.4rem" aria-hidden="true">${billIcon(b.name)}</span>
        <div style="min-width:0"><div class="t">${esc(b.name)} ${pill}</div>
        <div class="m">Son ödeme ${dshort(r.due)}${r.pay ? ` · ödendi ${dshort(r.pay.t.date)}${a ? " · " + esc(accName(a)) : ""}` : a ? " · " + esc(accName(a)) : ""}</div></div></div>
      <div style="text-align:right;display:grid;gap:4px;justify-items:end">
        <div class="amt ${r.st === "late" ? "neg" : ""}">${r.pay ? money(r.pay.t.amount) : r.exp ? `<span class="muted" style="font-weight:400;font-size:.8rem">≈</span> ${money(r.exp)}` : `<span class="muted">tutar ?</span>`}</div>
        <span style="display:flex;gap:4px;flex-wrap:wrap;justify-content:end">${r.pay ? `<button class="btn small ghost" data-edit-txn="${esc(r.pay.t.id)}" style="padding:2px 6px">Ödemeyi aç</button>` : `<button class="btn small primary" data-bill-pay="${esc(b.id)}|${m}">Öde</button>`}<button class="btn small" data-bill-edit="${esc(b.id)}" aria-label="Düzenle / sil" title="Düzenle / sil">✎</button></span></div></div>`; };
  return `<section class="panel"><div class="ph"><div><h2>Sabit giderler</h2><p>Faturalar ve her ay tekrar eden ödemeler</p></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-act="notif">${nperm === "granted" ? "🔔 Bildirimler açık" : "🔔 Bildirimleri aç"}</button><button class="btn primary" data-act="bill-new">+ Gider ekle</button></div></div>
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:4px 0 12px">
      <button class="btn small" data-bill-month="${mAdd(m, -1)}" aria-label="Önceki ay">‹</button><b style="font-size:1.05rem">${mfmtL.format(pd(m + "-01"))}</b><button class="btn small" data-bill-month="${mAdd(m, 1)}" aria-label="Sonraki ay">›</button></div>
    <div class="grid g-kpi" style="grid-template-columns:repeat(auto-fit,minmax(130px,1fr))">
      <div class="kpi" style="padding:4px 0"><div class="lbl">Bu ay toplam</div><div class="val">${money(tot)}</div></div>
      <div class="kpi" style="padding:4px 0"><div class="lbl">Ödenen</div><div class="val pos">${money(paid)}</div></div>
      <div class="kpi" style="padding:4px 0"><div class="lbl">Kalan</div><div class="val ${left ? "neg" : ""}">${money(left)}</div></div>
      <div class="kpi" style="padding:4px 0"><div class="lbl">Geciken</div><div class="val ${late ? "neg" : ""}">${late}</div></div></div>
    <div class="list" style="margin-top:10px">${rows.map(row).join("") || `<p class="muted">${all.length ? "Bu ay ödenecek sabit gider yok." : "Henüz sabit gider eklemedin. Aşağıdan hızlıca ekleyebilirsin."}</p>`}</div>
    ${(() => { // kredi kartı ödemeleri: son ödeme, kalan borç, hangi hesaptan
      const cards = S.accounts.filter(x => isCredit(x) && (limitInfo(x) || balanceOf(x) < -0.005)); if (!cards.length) return "";
      return `<div style="margin-top:14px"><div class="dhead" style="padding-left:0"><span>💳 Kredi kartı ödemeleri</span><span>son ödeme · hatırlatma</span></div>${cards.map(c => {
        const D = limitInfo(c) ? cardDue(c) : null, used = Math.max(0, -balanceOf(c)), src = acc(cardPayFrom(c)), done = D && D.rest < 0.01;
        const pill = !D ? `<span class="pill">son ödeme günü yok</span>` : done && used < 0.01 ? `<span class="pill">Borç yok</span>` : done ? `<span class="pill pos">Ödendi ✓</span>` : D.left < 0 ? `<span class="pill neg">${-D.left} gün gecikti</span>` : `<span class="pill ${D.left <= 3 ? "warn" : ""}">${D.left === 0 ? "Bugün" : D.left + " gün kaldı"}</span>`;
        return `<div class="row" style="align-items:center"><div class="click" data-open-account="${esc(c.id)}" style="cursor:pointer;min-width:0;display:flex;gap:10px;align-items:center"><span style="font-size:1.4rem" aria-hidden="true">💳</span>
          <div style="min-width:0"><div class="t">${esc(accName(c))} ${pill}</div>
          <div class="m">${D ? `Son ödeme ${D.est && !c.dueDay ? "≈ " : ""}${dshort(D.due)} · asgari ${money0(D.minRest)}` : "Kartı düzenleyip son ödeme gününü gir"}${src ? " · " + esc(accName(src)) + " hesabından" : ""}${+c.payRemind < 0 ? " · hatırlatma kapalı" : ""}</div></div></div>
          <div style="text-align:right;display:grid;gap:4px;justify-items:end"><div class="amt ${D && !done && D.left < 0 ? "neg" : ""}">${D && !D.est ? money(done ? D.debt : D.rest) : `<span class="muted" style="font-weight:400;font-size:.8rem">borç</span> ${money(used)}`}</div>
          ${used >= 0.01 ? `<button class="btn small primary" data-card-pay="${esc(c.id)}">Öde</button>` : ""}</div></div>`; }).join("")}</div>`; })()}
    ${BILL_PRESETS.some(p => !used.has(p[0])) ? `<div style="margin-top:14px"><div class="dhead" style="padding-left:0"><span>Hızlı ekle</span></div><div style="display:flex;gap:8px;flex-wrap:wrap">${BILL_PRESETS.filter(p => !used.has(p[0])).map(p => `<button class="btn small" data-bill-preset="${esc(p[0])}">${billIcon(p[0])} ${esc(p[0])}</button>`).join("")}</div></div>` : ""}
    <p class="small-note" style="margin-top:12px">Ekstreden gelen ödemeler (ör. "Başkent Gaz Doğalgaz") otomatik "Ödendi" sayılır. Elle ödediğinde <b>Öde</b>'ye bas. Gideri düzenlemek ya da silmek için <b>✎</b>'ye bas. ${nperm === "granted" ? "Son ödeme gününden önce bildirim gelir." : "Hatırlatma için bildirimleri aç ya da gideri düzenleyip <b>Google Takvim'e ekle</b>."}</p></section>`;
}
function billForm(b, preset) {
  const P = preset ? BILL_PRESETS.find(x => x[0] === preset) : null;
  b = b || (P ? { name: P[0], cat: P[1], sub: P[2], match: P[3], day: 15, freq: "aylık", remind: 3 } : { day: 15, freq: "aylık", remind: 3 });
  const catSel = b.cat ? b.cat + (b.sub ? "|" + b.sub : "") : "Faturalar";
  openSheet(b.id ? "Sabit gideri düzenle" : "Yeni sabit gider", `<form class="form" id="frm" data-kind="bill" data-id="${esc(b.id || "")}">
    <div class="f2"><label>Ad<input id="b-name" required value="${esc(b.name || "")}" placeholder="Örn. Elektrik"></label>
    <label>Kategori<select id="b-cat">${impCatOptions("gider", catSel)}</select></label></div>
    <div class="f2"><label>Son ödeme günü (ayın kaçı)<input id="b-day" type="number" min="1" max="31" required value="${esc(b.day || 15)}"></label>
    <label>Tahmini tutar (₺)<input id="b-amount" inputmode="decimal" value="${amtStr(b.amount)}" placeholder="Boşsa son ödemeden"></label></div>
    <label style="display:flex;gap:8px;align-items:center;font-weight:400"><input type="checkbox" id="b-noest" ${b.noEst ? "checked" : ""} style="width:auto"> Şu an borcu yok: tutar tahmin etme, gecikme sayma <span class="muted">(gider kalır, ödeyince tutarı yazarsın)</span></label>
    <div class="f2"><label>Sıklık<select id="b-freq">${opt([["aylık", "Her ay"], ["2ay", "2 ayda bir"], ["yıllık", "Yılda bir"]], b.freq || "aylık")}</select></label>
    <label id="b-month-row" ${b.freq === "yıllık" ? "" : "hidden"}>Hangi ay<select id="b-month">${opt([...Array(12)].map((_, i) => [String(i + 1), mfmtL.format(new Date(2026, i, 1)).split(" ")[0]]), String(b.month || 1))}</select></label></div>
    <div class="f2"><label>Ödeme hesabı<select id="b-acc"><option value="">— seçme —</option>${accOpts(b.accountId)}</select></label>
    <label>Hatırlatma<select id="b-remind">${opt([["0", "Son ödeme günü"], ["1", "1 gün önce"], ["3", "3 gün önce"], ["5", "5 gün önce"], ["7", "1 hafta önce"]], String(b.remind ?? 3))}</select></label></div>
    <label>Ekstrede tanıma kelimeleri <span class="muted" style="font-weight:400">(| ile ayır)</span><input id="b-match" value="${esc(b.match || "")}" placeholder="Örn. BASKENT GAZ|DOGALGAZ"></label>
    <p class="small-note" style="margin:0">Banka ekstresinde bu kelimeler geçen ödeme o ay için "Ödendi" sayılır.</p>
    ${b.id ? `<a class="btn" href="${esc(calUrl(b))}" target="_blank" rel="noopener" style="justify-content:center">📅 Google Takvim'e ekle (her ay hatırlatır)</a>` : ""}
    <div class="foot">${b.id ? `<button type="button" class="btn danger" data-act="bill-del" data-id="${esc(b.id)}">Sil</button>` : "<span></span>"}<div class="r"><button type="button" class="btn" data-close>Vazgeç</button><button class="btn primary" type="submit">Kaydet</button></div></div></form>`);
}

/* ---------- hatırlatma ve bildirimler ---------- */
// Yaklaşan ödemeler: sabit giderler + bekleyen vadeler. Uygulama açılınca bildirim; telefonda (yüklü uygulama) arka planda periyodik kontrol.
function collectReminders(days = 45) {
  const out = [], m0 = TODAY.slice(0, 7);
  for (const m of [mAdd(m0, -1), m0, mAdd(m0, 1), mAdd(m0, 2)]) for (const r of billRows(m)) {
    if (r.pay || r.st === "none" || r.due > addDays(TODAY, days)) continue;
    out.push({ key: "b:" + r.b.id + ":" + m, due: r.due, from: addDays(r.due, -(+r.b.remind || 0)), title: `${r.b.name} son ödeme ${r.due === TODAY ? "bugün" : dshort(r.due)}`, body: `${r.exp ? "Tahmini " + money(r.exp) + ". " : ""}${r.due < TODAY ? "Gecikti!" : "Ödemeyi unutma."}`, url: "./?tab=giderler" });
  }
  for (const a of S.accounts.filter(x => isCredit(x) && limitInfo(x))) { const D = cardDue(a); if (!D || D.rest < 0.01 || D.due > addDays(TODAY, days) || D.due < addDays(TODAY, -20)) continue;
    if (+a.payRemind < 0) continue; // kartta hatırlatma kapalı
    if (D.est && !a.dueDay && (D.left < 0 || !a.limitSyncAt || a.limitSyncAt.slice(0, 10) < addDays(D.due, -10))) continue; // tahmin güvenilir değilse uyarma
    const src = acc(cardPayFrom(a));
    out.push({ key: "k:" + a.id + ":" + D.due, due: D.due, from: addDays(D.due, -(a.payRemind != null && a.payRemind !== "" ? +a.payRemind : 3)), title: `${accName(a)} son ödeme ${D.due === TODAY ? "bugün" : dshort(D.due)}`, body: `${D.est ? "Tahmini borç " + money(D.rest) : "Ekstre borcu " + money(D.rest) + " · asgari " + money(D.minRest)}${src ? " · " + accName(src) + " hesabından" : ""}`, url: "./?tab=giderler" }); }
  for (const p of pending()) { if (p.due > addDays(TODAY, days)) continue; const c = con(p.contactId);
    out.push({ key: "p:" + p.id + ":" + p.due, due: p.due, from: addDays(p.due, -(+(p.remind ?? 3) || 0)), title: `${p.dir === "tahsilat" ? "Tahsilat" : "Ödeme"}: ${c ? c.name : (p.note || p.category)} · ${dshort(p.due)}`, body: money(p.amount), url: "./?tab=vadeler" }); }
  return out.sort((a, b) => a.due < b.due ? -1 : 1);
}
const dueReminders = () => collectReminders().filter(r => r.from <= TODAY);
async function syncReminders() {
  pushSync();
  try { const c = await caches.open("kd-data"); await c.put(new URL("kd-reminders.json", location.href).href, new Response(JSON.stringify({ at: TODAY, items: collectReminders(60) }), { headers: { "content-type": "application/json" } })); } catch (e) { }
}
async function notifyDue() {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  let sent = {}; try { sent = JSON.parse(ls.get("kd-notified") || "{}"); } catch (e) { }
  const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
  for (const r of dueReminders()) {
    const k = r.key + "@" + TODAY; if (sent[k]) continue; sent[k] = 1;
    try { if (reg) await reg.showNotification(r.title, { body: r.body, tag: r.key, icon: "icons/icon-192.png", badge: "icons/icon-192.png", data: { url: r.url } }); else new Notification(r.title, { body: r.body, tag: r.key }); } catch (e) { }
  }
  const keep = {}; Object.keys(sent).filter(k => k.slice(-10) >= addDays(TODAY, -3)).forEach(k => { keep[k] = 1; }); ls.set("kd-notified", JSON.stringify(keep));
  try { const c = await caches.open("kd-data"), u = new URL("kd-notified.json", location.href).href, r = await c.match(u), cur = r ? await r.json() : {}; await c.put(u, new Response(JSON.stringify({ ...cur, ...keep }), { headers: { "content-type": "application/json" } })); } catch (e) { }
}
async function enableNotifications() {
  if (!("Notification" in window)) { toast("Bu tarayıcı bildirim desteklemiyor. Google Takvim'e ekle seçeneğini kullan."); return; }
  const p = await Notification.requestPermission();
  if (p !== "granted") { toast("Bildirim izni verilmedi. Tarayıcı ayarlarından açabilirsin."); render(); return; }
  await syncReminders();
  try { const reg = await navigator.serviceWorker.ready; if (reg.periodicSync) await reg.periodicSync.register("kd-reminders", { minInterval: 12 * 3600e3 }); } catch (e) { }
  await pushToken();
  toast("Bildirimler açık"); render(); notifyDue();
}
const REMIND_OPTS = [["0", "Vade günü"], ["1", "1 gün önce"], ["2", "2 gün önce"], ["3", "3 gün önce"], ["5", "5 gün önce"], ["7", "1 hafta önce"], ["14", "2 hafta önce"], ["-1", "Bildirim yok"]];
const remindTxt = n => +n < 0 ? "bildirim yok" : +n === 0 ? "vade günü" : `${n} gün önce`;
const pushKey = () => (firebaseConfig.vapidKey || meta.vapidKey || "").trim();
const devId = () => { let d = ls.get("kd-dev"); if (!d) { d = Math.random().toString(36).slice(2, 10); ls.set("kd-dev", d); } return d; };
const Push = { on: false, err: "" };
// Uygulama kapalıyken bildirim: Firebase Cloud Messaging. Telefon jetonu ve yaklaşan ödemeler meta belgesine yazılır,
// GitHub Actions'taki zamanlanmış görev (tools/push.mjs) her gün bunları okuyup bildirimi gönderir.
async function pushToken() {
  if (!live() || !pushKey() || !("PushManager" in window) || !("Notification" in window) || Notification.permission !== "granted") return false;
  try {
    const M = await import(FB + "firebase-messaging.js"); if (!(await M.isSupported())) { Push.err = "Bu tarayıcı anlık bildirimi desteklemiyor"; return false; }
    const reg = await navigator.serviceWorker.ready;
    const tok = await M.getToken(M.getMessaging(fb.appInst), { vapidKey: pushKey(), serviceWorkerRegistration: reg });
    if (!tok) return false;
    const cur = meta.fcm || {}, d = devId();
    if (cur[d] !== tok) await fb.fs.setDoc(metaRef(), { fcm: { ...cur, [d]: tok } }, { merge: true });
    Push.on = true; Push.err = ""; return true;
  } catch (e) { Push.err = String(e && e.message || e).slice(0, 120); return false; }
}
let pushT;
function pushSync() { // yaklaşan ödemeleri sunucu tarafı gönderici için meta belgesine yaz (değiştiyse)
  if (!live()) return; clearTimeout(pushT);
  pushT = setTimeout(() => {
    const items = collectReminders(60).map(r => ({ k: r.key, f: r.from, d: r.due, t: r.title, b: r.body, u: r.url }));
    if (JSON.stringify(items) === JSON.stringify((meta.push || {}).items || [])) return;
    fb.fs.setDoc(metaRef(), { push: { at: new Date().toISOString(), items } }, { merge: true }).catch(() => { });
  }, 1500);
}
async function testNotification() {
  if (!("Notification" in window) || Notification.permission !== "granted") return enableNotifications();
  const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration(), n = dueReminders()[0];
  const title = n ? n.title : "Kasa Defteri bildirimi çalışıyor ✓", body = n ? n.body : "Vadesi yaklaşan ödemelerde böyle haber vereceğim.";
  try { if (reg) await reg.showNotification(title, { body, tag: "kd-test", icon: "icons/icon-192.png", badge: "icons/icon-192.png", data: { url: "./?tab=vadeler" } }); else new Notification(title, { body }); toast("Test bildirimi gönderildi"); } catch (e) { toast("Bildirim gösterilemedi: " + e.message); }
}
function pushKeyForm() {
  openSheet("Kapalıyken bildirim (Web Push)", `<form class="form" id="frm" data-kind="vapid">
    <p class="small-note" style="margin:0">Firebase konsolu → Proje ayarları → <b>Cloud Messaging</b> → <b>Web yapılandırması</b> → <b>Web Push sertifikaları</b> → "Anahtar çifti oluştur". Çıkan <b>açık anahtarı</b> (BF… ile başlar) buraya yapıştır. Bu anahtar gizli değildir.</p>
    <label>Web Push açık anahtarı (VAPID)<input id="f-vapid" value="${esc(pushKey())}" placeholder="BF..." autocomplete="off"></label>
    ${Push.err ? `<p class="neg" style="margin:0;font-size:.84rem">${esc(Push.err)}</p>` : ""}
    <div class="foot"><span></span><div class="r"><button type="button" class="btn" data-close>Vazgeç</button><button class="btn primary">Kaydet</button></div></div></form>`);
}
function notifPanel(compact) {
  const sup = "Notification" in window, perm = sup ? Notification.permission : "unsupported";
  const plans = pending().length, next = collectReminders(60).find(r => r.due >= TODAY);
  if (compact && perm === "granted") return "";
  if (perm !== "granted") return `<section class="panel" style="border-left:3px solid var(--accent)"><div class="ph"><div><h2>🔔 Vade bildirimleri</h2><p>${perm === "denied" ? "Bildirim izni kapalı. Telefon ayarları → Uygulamalar/Siteler → Kasa Defteri → Bildirimler'den aç." : !sup ? "Bu tarayıcı bildirim desteklemiyor. iPhone'da önce Paylaş → Ana Ekrana Ekle ile uygulamayı yükle, oradan aç." : `Vadesi yaklaşan ${plans ? plans + " ödeme/tahsilat" : "ödemeler"}, faturalar ve kart son ödeme günleri için telefonuna uygulama bildirimi gelsin.`}</p></div>
    ${perm === "default" ? `<button class="btn primary" data-act="notif">Bildirimleri aç</button>` : ""}</div></section>`;
  return `<section class="panel"><div class="ph"><div><h2>🔔 Bildirimler açık</h2><p>${next ? `Sıradaki: ${esc(next.title)} · bildirim ${next.from <= TODAY ? "bugün" : dshort(next.from)}` : "Yaklaşan vade yok."} Her vadenin ne kadar önce hatırlatılacağını vadeyi düzenleyerek seçebilirsin.</p>
    <p class="small-note" style="margin:4px 0 0">${pushKey() ? (Push.on ? "✓ Uygulama kapalıyken de bildirim gelir (Web Push)." : "Web Push anahtarı kayıtlı; bu cihaz kaydediliyor…") : "Şu an bildirimler uygulamayı açınca ve telefon izin verdikçe arka planda gelir. Uygulama hiç açılmasa da gelmesi için Web Push'u kur."}</p></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn small" data-act="notif-test">Test bildirimi</button><button class="btn small" data-act="push-key">${pushKey() ? "Web Push ayarı" : "Web Push'u kur"}</button></div></div></section>`;
}
function remindersPanel() {
  const due = dueReminders(); if (!due.length) return "";
  return `<section class="panel" style="border-left:3px solid var(--warn)"><div class="ph"><div><h2>🔔 Hatırlatmalar</h2><p>${due.length} ödeme yaklaşıyor ya da gecikti</p></div><button class="btn small" data-tab="giderler">Giderler</button></div>
    <div class="list">${due.slice(0, 6).map(r => `<div class="row"><div><div class="t ${r.due < TODAY ? "neg" : ""}">${esc(r.title)}</div><div class="m">${esc(r.body)}</div></div><div class="amt ${r.due < TODAY ? "neg" : ""}" style="font-size:.85rem">${r.due < TODAY ? `${-diffDays(TODAY, r.due)} gün gecikti` : r.due === TODAY ? "bugün" : diffDays(TODAY, r.due) + " gün"}</div></div>`).join("")}</div></section>`;
}

/* --- veri kontrolü: analizi bozan kayıtlar --- */
const ignored = () => { try { return JSON.parse(ls.get("kd-ign") || "{}"); } catch (e) { return {}; } };
function dataIssues() {
  const ign = ignored(), sn = mySurname();
  const dupAmt = S.txns.filter(t => t.type !== "transfer" && !ign[t.id] && splitDup(t.amount));
  const moves = S.txns.filter(t => t.type !== "transfer" && !isMove(t) && !ign[t.id] && IMP.ownMove(t.note, sn));
  const mv = new Set(moves.map(t => t.id));
  // taksitli alışverişin Vade Farkı / KKDF / BSMV satırı alışverişin tutarıyla okunmuş (ekstre sütun hatası) → fazladan gider
  const kk = (accId, date, amt, d) => accId + "|" + date + "|" + (+amt).toFixed(2) + "|" + IMP.learnKey(d || "");
  const mains = new Set(S.txns.filter(t => t.type === "gider" && !IMP.feeBase(t.note)).map(t => kk(t.accountId, t.date, t.amount, t.note)));
  const feeDup = S.txns.filter(t => t.type === "gider" && !ign[t.id] && IMP.feeBase(t.note) && mains.has(kk(t.accountId, t.date, t.amount, IMP.feeBase(t.note))));
  const fd = new Set(feeDup.map(t => t.id));
  const recat = S.txns.filter(t => t.type !== "transfer" && !fd.has(t.id) && (/^Diğer (gider|gelir)$/.test(t.category || "") || (/TAKS[İI]T/i.test(t.note || "") && t.category === "Ulaşım")) && t.note && !mv.has(t.id) && !ign[t.id]).map(t => {
    let g = IMP.guessCategory(t.note, t.type === "gelir" ? 1 : -1, {}); if (/^Diğer/.test(g) && /^Diğer/.test(t.category)) return null; if (g === t.category) return null;
    if (!g.includes("|")) { const gs = IMP.guessSub(t.note); if (gs && subsOf(t.type, g).includes(gs)) g += "|" + gs; }
    return { t, g };
  }).filter(Boolean);
  return { dupAmt, moves, recat, feeDup, n: dupAmt.length + moves.length + recat.length + feeDup.length };
}
function dataCheckNotice() {
  const D = dataIssues(); if (!D.n) return "";
  const parts = [D.feeDup.length ? `<b>${D.feeDup.length} taksit ücret satırı (vade farkı/KKDF/BSMV) alışveriş tutarıyla okunmuş</b>, giderlerin ${money0(sum(D.feeDup, txTRY))} fazla görünüyor` : "", D.dupAmt.length ? `<b>${D.dupAmt.length} işlemin tutarı hatalı okunmuş</b> (ör. ${money(D.dupAmt[0].amount)} → ${money(splitDup(D.dupAmt[0].amount))})` : "", D.moves.length ? `<b>${D.moves.length} işlem kendi hesapların arasında para aktarımı</b> ama gelir/gider sayılıyor (${money0(sum(D.moves, txTRY))})` : "", D.recat.length ? `<b>${D.recat.length} "Diğer" kaydı</b> artık kategorilenebiliyor` : ""].filter(Boolean);
  return `<div class="notice warn" style="margin:0 0 14px"><span>Özetteki rakamlar şu yüzden yanıltıcı: ${parts.join("; ")}.</span><button class="btn small primary" data-act="data-check">İncele ve düzelt</button></div>`;
}
function dataCheckPanel() {
  const D = dataIssues(), sn = mySurname();
  const row = (t, right, why) => `<label class="row" style="grid-template-columns:auto minmax(0,1fr) auto;cursor:pointer"><input type="checkbox" class="dc-sel" value="${esc(t.id)}" checked style="width:auto">
    <span style="min-width:0"><span class="t" style="display:block;font-size:.88rem">${esc((t.note || catLabel(t)).slice(0, 70))}</span><span class="m">${dshort(t.date)} · ${esc(accName(acc(t.accountId)) || "")} · ${why}</span></span><span class="amt" style="font-size:.86rem;text-align:right">${right}</span></label>`;
  openSheet("Veri kontrolü", `<div class="form" id="dcPanel">
    ${D.feeDup.length ? `<div><b>Hatalı okunan taksit ücret satırları · ${money(sum(D.feeDup, txTRY))}</b><p class="small-note" style="margin:2px 0 6px">Kart ekstresinde taksitli alışverişin altındaki <b>Vade Farkı, KKDF ve BSMV</b> satırları, alışverişin kendi tutarıyla okunmuş. Böylece aynı alışveriş 3–4 kez gider sayılmış. Gerçek ücretler birkaç lira; seçilen satırlar <b>silinir</b>, asıl alışveriş kalır.</p>
      <div class="list" style="max-height:40vh;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:0 8px">${D.feeDup.sort((a, b) => b.amount - a.amount).map(t => row(t, `<span class="neg">−${money(t.amount)}</span>`, "silinecek")).join("")}</div></div>` : ""}
    ${D.dupAmt.length ? `<div><b>Hatalı okunan tutarlar</b><p class="small-note" style="margin:2px 0 6px">Yurt dışı harcamalarda ekstredeki iki tutar sütunu yan yana okunup birleşmiş. Okuyucu düzeltildi; bu kayıtların tutarı da düzelir.</p>
      <div class="list" style="border:1px solid var(--line);border-radius:8px;padding:0 8px">${D.dupAmt.map(t => row(t, `<s class="muted">${money(t.amount)}</s><br><b>${money(splitDup(t.amount))}</b>`, esc(t.category || ""))).join("")}</div></div>` : ""}
    ${D.moves.length ? `<div><b>Kendi hesapların arası para hareketleri</b><p class="small-note" style="margin:2px 0 6px">Kendi hesabından kendine havale, kart borcu ödemesi, ATM yatırma/çekme gibi hareketler gelir veya gider değildir; analizde gelirini ve giderini şişirir. Seçilenler <b>"${MOVE_CAT}"</b> kategorisine alınır: bakiyeler değişmez, sadece analiz ve raporlardan çıkar.</p>
      <div class="list" style="max-height:44vh;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:0 8px">${D.moves.sort((a, b) => b.amount - a.amount).map(t => row(t, `<span class="${t.type === "gelir" ? "pos" : "neg"}">${t.type === "gelir" ? "+" : "−"}${money(t.amount)}</span>`, `${t.type} · ${esc(IMP.ownMove(t.note, sn))}`)).join("")}</div></div>` : ""}
    ${D.recat.length ? `<div><b>Kategorisi bulunabilen "Diğer" kayıtları</b><p class="small-note" style="margin:2px 0 6px">Yeni eklenen tanıma kurallarıyla (lokanta, EGO, KKDF/vade farkı, mobilya…) bu kayıtların kategorisi bulundu.</p>
      <div class="list" style="max-height:36vh;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:0 8px">${D.recat.map(({ t, g }) => row(t, `<span class="${t.type === "gelir" ? "pos" : "neg"}">${money(t.amount)}</span>`, `→ <b>${esc(g.replace("|", " › "))}</b>`)).join("")}</div></div>` : ""}
    <div class="foot"><button type="button" class="btn ghost small" data-act="dc-ignore">Seçilenleri yok say</button><div class="r"><button type="button" class="btn" data-close>Vazgeç</button><button type="button" class="btn primary" data-act="dc-apply">Seçilenleri düzelt</button></div></div>
  </div>`);
}
async function dataCheckApply(ignore) {
  const ids = new Set([...document.querySelectorAll(".dc-sel:checked")].map(i => i.value)); if (!ids.size) { toast("Önce kayıt seç."); return; }
  if (ignore) { const g = ignored(); ids.forEach(id => { g[id] = 1; }); ls.set("kd-ign", JSON.stringify(g)); toast(`${ids.size} kayıt yok sayıldı`); closeSheet(); return render(); }
  const DI = dataIssues(), sn = mySurname(), ops = [], rc = new Map(DI.recat.map(x => [x.t.id, x.g])), fdel = new Set(DI.feeDup.map(t => t.id));
  for (const t of S.txns.filter(t => ids.has(t.id))) {
    if (fdel.has(t.id)) { ops.push({ type: "delete", col: "txns", id: t.id }); continue; }
    const o = { ...t }, f = splitDup(t.amount);
    if (f) { o.amount = f; const p = (o.importKey || "").split("|"); if (p.length >= 3) { p[2] = String((+p[2] < 0 ? -1 : 1) * f); o.importKey = p.join("|"); } }
    if (!isMove(t) && IMP.ownMove(t.note, sn)) { o.category = MOVE_CAT; o.sub = ""; }
    else if (rc.has(t.id)) { const [c, sb = ""] = rc.get(t.id).split("|"); o.category = c; o.sub = sb; }
    const { id, ...d } = o; ops.push({ type: "set", col: "txns", id, data: d });
  }
  if (live()) { if (!(await safe(() => batchWrite(ops)))) return; Drive.dirty(); }
  else { ops.forEach(o => { const i = S.txns.findIndex(t => t.id === o.id); if (o.type === "delete") S.txns.splice(i, 1); else S.txns[i] = { id: o.id, ...o.data }; }); saveDemo(); }
  toast(`${ops.length} kayıt düzeltildi`); closeSheet(); render();
}

/* --- yüklenen ekstreler: geri al / taşı --- */
function importBatches() {
  const m = new Map();
  for (const t of S.txns) {
    if (!t.importKey) continue;
    const ia = t.importAcc || t.accountId, k = (t.importId || "eski") + "|" + ia;
    if (!m.has(k)) m.set(k, { key: k, legacy: !t.importId, file: t.importFile || "", at: t.importAt || "", accountId: ia, txs: [] });
    m.get(k).txs.push(t);
  }
  return [...m.values()].map(b => { const d = b.txs.map(t => t.date).sort(); return { ...b, from: d[0], to: d[d.length - 1], inc: sum(b.txs.filter(t => t.type === "gelir"), t => t.amount), exp: sum(b.txs.filter(t => t.type === "gider"), t => t.amount), prevOpening: b.txs.find(t => t.importPrevOpening != null)?.importPrevOpening }; })
    .sort((x, y) => (y.at || "") < (x.at || "") ? -1 : 1);
}
function importsPanel() {
  const bs = importBatches();
  openSheet("Yüklenen ekstreler", `<div class="form">
    ${otherTxs().length ? `<button class="btn" type="button" data-act="recat" style="justify-self:start">"Diğer"deki ${otherTxs().length} işlemi otomatik kategorilendir</button>` : ""}
    <p style="margin:0">Yanlış hesaba ya da yanlış ekstre yüklediysen ilgili satıra dokun; işlemleri toplu <b>silebilir</b> veya <b>doğru hesaba taşıyabilirsin</b>.</p>
    <div class="list">${bs.map(b => { const ac = acc(b.accountId);
      return `<div class="row click" data-batch="${esc(b.key)}"><div style="min-width:0"><div class="t">${esc(b.legacy ? "Önceki içe aktarımlar" : (b.file || "Ekstre"))}</div>
        <div class="m">${esc(ac ? accName(ac) : "Silinmiş hesap")} · ${b.txs.length} işlem · ${dshort(b.from)} – ${dshort(b.to)}${b.at ? " · yüklendi " + tfmt.format(new Date(b.at)) : ""}</div></div>
        <div class="amt" style="font-size:.85rem"><span class="pos">+${money0(b.inc)}</span><br><span class="neg">−${money0(b.exp)}</span></div></div>`; }).join("") || `<p class="muted">Ekstreden yüklenmiş işlem yok.</p>`}</div>
    <div class="foot"><span></span><div class="r"><button class="btn" data-close>Kapat</button></div></div></div>`);
}
function batchPanel(key) {
  const b = importBatches().find(x => x.key === key); if (!b) return importsPanel();
  const ac = acc(b.accountId), code = accAsset(ac);
  const prevOk = b.prevOpening != null && ac && b.txs.some(t => t.importPrevOpening != null && t.importKey.startsWith(ac.id + "|"));
  openSheet("Ekstreyi düzelt", `<div class="form" id="batchPanel" data-key="${esc(key)}">
    <p style="margin:0"><b>${esc(b.legacy ? "Önceki içe aktarımlar" : (b.file || "Ekstre"))}</b> · ${esc(ac ? accName(ac) : "")}<br><span class="muted" style="font-size:.88rem">${b.txs.length} işlem · ${dshort(b.from)} – ${dshort(b.to)}</span></p>
    ${b.legacy ? `<p class="small-note" style="margin:0">Bu kayıtlar ekstre geçmişi tutulmadan önce yüklendi; bu hesaba ekstreden gelen tüm işlemler birlikte listeleniyor. Doğru olanların işaretini kaldır.</p>` : ""}
    <label style="display:flex;gap:8px;align-items:center;font-size:.88rem"><input type="checkbox" id="b-all" style="width:auto" checked> Tümünü seç</label>
    <div class="list" style="max-height:40vh;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:0 8px">
      ${b.txs.slice().sort((x, y) => x.date < y.date ? -1 : 1).map(t => `<label class="row" style="grid-template-columns:auto minmax(0,1fr) auto;cursor:pointer"><input type="checkbox" class="b-sel" value="${esc(t.id)}" checked style="width:auto">
        <span style="min-width:0"><span class="t" style="display:block;font-size:.9rem">${esc(t.note || catLabel(t))}</span><span class="m">${dshort(t.date)} · ${esc(catLabel(t))}</span></span>
        ${(() => { const inn = t.type === "gelir" || (t.type === "transfer" && t.toAccountId === b.accountId), v = t.type === "transfer" && t.toAccountId === b.accountId ? (t.toAmount ?? t.amount) : t.amount;
          return `<span class="amt ${inn ? "pos" : "neg"}" style="font-size:.9rem">${t.type === "transfer" ? "⇄ " : ""}${inn ? "+" : "−"}${fmtAsset(v, code)}</span>`; })()}</label>`).join("")}
    </div>
    ${code !== "TRY" ? `<div style="display:grid;gap:8px;border-top:1px solid var(--line);padding-top:12px">
      <b>Tutarlar TL olarak mı kaydedildi?</b>
      <p class="small-note" style="margin:0">Örneğin 3 gr altın alımı ${fmtAsset(13000, code)} gibi görünüyorsa, seçilenleri ${esc(unitOf(code))} cinsine çevir. Miktar açıklamada yazıyorsa (ör. "3 GR") o kullanılır, yoksa güncel kurla (1 ${esc(unitOf(code))} = ${money(rateOf(code) || 0)}) hesaplanır.</p>
      <div><button class="btn primary" type="button" data-act="batch-unit">Seçilenleri ${esc(unitOf(code))} cinsine çevir</button></div></div>` : ""}
    <div style="display:grid;gap:8px;border-top:1px solid var(--line);padding-top:12px">
      <b>Doğru hesaba taşı</b>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><select id="b-target" style="flex:1 1 200px">${accOpts(S.accounts.find(x => x.id !== b.accountId)?.id)}</select><button class="btn primary" type="button" data-act="batch-move">Seçilenleri taşı</button></div>
    </div>
    <div style="display:grid;gap:8px;border-top:1px solid var(--line);padding-top:12px">
      <b>Ya da tamamen sil</b>
      ${prevOk && +ac.opening !== b.prevOpening ? `<label style="display:flex;gap:8px;align-items:center;font-size:.88rem"><input type="checkbox" id="b-restore" style="width:auto" checked> Yükleme sırasında değişen açılış bakiyesini eski değerine (${fmtAsset(b.prevOpening, code)}) döndür</label>` : ""}
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn danger" type="button" data-act="batch-del">Seçilenleri sil</button><button class="btn" type="button" data-act="imports">Geri</button></div>
    </div></div>`);
}
async function batchApply(kind, btn) {
  const key = $("#batchPanel").dataset.key, b = importBatches().find(x => x.key === key); if (!b) return;
  const ids = new Set([...document.querySelectorAll(".b-sel:checked")].map(i => i.value));
  const list = b.txs.filter(t => ids.has(t.id)); if (!list.length) { toast("Önce işlem seç."); return; }
  if (kind === "del" && btn.dataset.armed !== "1") { btn.dataset.armed = "1"; btn.textContent = `Evet, ${list.length} işlemi sil`; return; }
  const ops = [];
  if (kind === "unit") {
    const code = accAsset(acc(b.accountId));
    list.forEach(t => { if (t.type === "transfer") return; const c = tlToUnit(+t.amount, t.note || "", code); if (!c.qty) return;
      const parts = (t.importKey || "").split("|"); if (parts.length >= 3) parts[2] = String((+parts[2] < 0 ? -1 : 1) * c.qty);
      const { id, ...d } = { ...t, amount: c.qty, rate: c.price, tlAmount: +t.amount, importKey: parts.join("|") }; ops.push({ type: "set", col: "txns", id, data: d }); });
    if (!ops.length) { toast("Kur bulunamadı; Kurlar'dan fiyat gir."); return; }
  } else if (kind === "del") {
    list.forEach(t => ops.push({ type: "delete", col: "txns", id: t.id }));
    const ac = acc(b.accountId); if ($("#b-restore")?.checked && ac) { const { id, ...d } = { ...ac, opening: b.prevOpening }; ops.push({ type: "set", col: "accounts", id, data: d }); }
  } else {
    const to = $("#b-target").value; if (to === b.accountId) { toast("Farklı bir hesap seç."); return; }
    list.forEach(t => { const side = t.importAcc && t.toAccountId === t.importAcc ? { toAccountId: to } : { accountId: to };
      const { id, importPrevOpening, ...d } = { ...t, ...side, ...(t.importAcc ? { importAcc: to } : {}), importKey: t.importKey.replace(/^[^|]+/, to) }; ops.push({ type: "set", col: "txns", id, data: d }); });
  }
  if (live()) { if (!(await safe(() => batchWrite(ops)))) return; Drive.dirty(); }
  else {
    for (const o of ops) { if (o.type === "delete") S.txns = S.txns.filter(t => t.id !== o.id); else if (o.col === "txns") { const i = S.txns.findIndex(t => t.id === o.id); S.txns[i] = { id: o.id, ...o.data }; } else { const ac = acc(o.id); Object.assign(ac, o.data); } }
    saveDemo(); render();
  }
  toast(kind === "unit" ? `${ops.length} işlem ${unitOf(accAsset(acc(b.accountId)))} cinsine çevrildi` : kind === "del" ? `${list.length} işlem silindi` : `${list.length} işlem ${accName(acc($("#b-target").value))} hesabına taşındı`);
  closeSheet();
}

/* --- toplu kategori düzeltme --- */
function learnedMap() {
  const m = {}; S.txns.slice().sort((a, b) => a.date < b.date ? -1 : 1).forEach(t => { if (t.note && t.category && !/^Diğer/.test(t.category) && t.type !== "transfer") m[IMP.learnKey(t.note)] = t.category + (t.sub ? "|" + t.sub : ""); }); return m;
}
const otherTxs = () => S.txns.filter(t => t.importKey && t.type !== "transfer" && /^Diğer (gider|gelir)$/.test(t.category || ""));
async function recategorize() {
  const learned = learnedMap(), ops = []; let n = 0;
  for (const t of S.txns.filter(t => t.importKey && t.type !== "transfer")) {
    const note = IMP.cleanDesc(t.note || ""); const isOther = /^Diğer/.test(t.category || "");
    const upd = { ...t, note };
    if (isOther) {
      let g = IMP.guessCategory(note, t.type === "gelir" ? 1 : -1, learned);
      if (!g.includes("|")) { const gs = IMP.guessSub(note); if (gs && subsOf(t.type, g).includes(gs)) g += "|" + gs; }
      const [c, sub = ""] = g.split("|"); if (c !== t.category) { upd.category = c; upd.sub = sub; n++; }
    }
    if (upd.note !== t.note || upd.category !== t.category) { const { id, ...d } = upd; ops.push({ type: "set", col: "txns", id, data: d }); }
  }
  if (!ops.length) { toast("Yeni tahmin edilebilecek kategori bulunamadı."); return; }
  if (live()) { if (!(await safe(() => batchWrite(ops)))) return; Drive.dirty(); }
  else { ops.forEach(o => { const i = S.txns.findIndex(t => t.id === o.id); S.txns[i] = { id: o.id, ...o.data }; }); saveDemo(); render(); }
  const left = otherTxs().length;
  toast(`${n} işleme kategori verildi${left ? `; ${left} işlem hâlâ "Diğer"de` : ""}`);
}
function offerBulk(t, oldCat) {
  const k = IMP.learnKey(t.note || ""); if (!k || !t.note) return;
  const same = S.txns.filter(x => x.id !== t.id && x.type === t.type && x.note && IMP.learnKey(x.note) === k && x.category === oldCat);
  if (!same.length) return;
  ui.bulk = { ids: same.map(x => x.id), category: t.category, sub: t.sub || "" };
  openSheet("Benzer işlemler", `<div class="form"><p style="margin:0"><b>${esc(IMP.cleanDesc(t.note))}</b> için ${same.length} işlem daha var ve hepsi "${esc(oldCat)}" kategorisinde.</p>
    <p style="margin:0">Hepsini <b>${esc(catLabel(t))}</b> yapayım mı? Gelecek ekstrelerde de bu yer otomatik bu kategoriye düşer.</p>
    <div class="foot"><span></span><div class="r"><button class="btn" data-close>Hayır, sadece bunu</button><button class="btn primary" data-act="bulk-apply">Hepsini değiştir (${same.length})</button></div></div></div>`);
}
async function bulkApply() {
  const B = ui.bulk; if (!B) return closeSheet();
  const ops = B.ids.map(id => S.txns.find(t => t.id === id)).filter(Boolean).map(t => { const { id, ...d } = { ...t, category: B.category, sub: B.sub }; return { type: "set", col: "txns", id, data: d }; });
  if (live()) { if (!(await safe(() => batchWrite(ops)))) return; Drive.dirty(); }
  else { ops.forEach(o => { const i = S.txns.findIndex(t => t.id === o.id); S.txns[i] = { id: o.id, ...o.data }; }); saveDemo(); render(); }
  toast(`${ops.length} işlem güncellendi`); ui.bulk = null; closeSheet();
}

/* ---------- işlemleri sıfırla (hesaplar kalır) ---------- */
const RESET_FIELDS = ["syncBal", "syncDate", "syncIds", "limitSyncAt", "syncSpent", "spentDate", "spentIds", "stmtDebt", "stmtDate", "minPay", "dueDate", "futInst", "futInstDate"];
function resetForm() {
  const rows = S.accounts.map(a => { const b = balanceOf(a), code = accAsset(a);
    return `<div class="row" style="grid-template-columns:minmax(0,1fr) 150px;align-items:center"><div style="min-width:0"><div class="t" style="font-size:.9rem">${esc(accName(a))}</div><div class="m">şu an ${esc(fmtAsset(b, code))}${isCredit(a) ? " · kart borcu eksi yazılır" : ""}</div></div>
      <input class="rs-bal num" data-id="${esc(a.id)}" inputmode="decimal" value="0" aria-label="${esc(accName(a))} başlangıç bakiyesi" style="text-align:right"></div>`; }).join("");
  openSheet("İşlemleri sıfırla", `<div class="form" id="resetPanel">
    <div class="notice warn" style="margin:0;display:block">${S.txns.length ? `<b>${S.txns.length} işlem kalıcı olarak silinecek.</b>` : "<b>Silinecek işlem yok;</b> sadece başlangıç bakiyeleri ve kart eşitlemeleri yenilenir."} Hesapların, kartların, limitleri ve ayarları kalır. ${S.plans.length || S.contacts.length ? "Vadeler ve cariler aşağıda seçmezsen kalır." : ""} Silmeden önce bilgisayarına/telefonuna otomatik bir <b>yedek dosyası</b> indirilir; istersen sonra "Yedek dosyasından yükle" ile geri dönebilirsin.</div>
    <div><b>Hesaplar hangi bakiyeyle başlasın?</b>
      <div class="seg" role="group" style="margin:6px 0;flex-wrap:wrap"><button type="button" data-rs="zero" aria-pressed="true">Hepsi 0</button><button type="button" data-rs="cards" aria-pressed="false">Kart borçları 0</button><button type="button" data-rs="keep" aria-pressed="false">Bugünkü bakiyeler</button></div>
      <p class="small-note" style="margin:0 0 6px">Varsayılan: <b>hepsi 0</b> (kart borçları dahil). Her hesabın yeni başlangıç bakiyesini buradan düzeltebilirsin (bankadaki gerçek bakiyeyi yazman en doğrusu). Kart ekstre/limit eşitlemeleri de sıfırlanır.</p>
      <div class="list" style="max-height:38vh;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:0 8px">${rows}</div></div>
    <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="rs-plans" style="width:auto"> Vadeleri de sil (${S.plans.length})</label>
    <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="rs-contacts" style="width:auto"> Carileri de sil (${S.contacts.length})</label>
    <label>Onaylamak için <b>SIFIRLA</b> yaz<input id="rs-confirm" autocomplete="off" placeholder="SIFIRLA"></label>
    <div class="foot"><span></span><div class="r"><button type="button" class="btn" data-close>Vazgeç</button><button type="button" class="btn danger" data-act="reset-go">Yedeği indir ve sıfırla</button></div></div></div>`);
}
async function resetTxns() {
  if (($("#rs-confirm").value || "").trim().toLocaleUpperCase("tr") !== "SIFIRLA") { toast("Onay için SIFIRLA yaz."); $("#rs-confirm").focus(); return; }
  const bal = {}; document.querySelectorAll(".rs-bal").forEach(i => { bal[i.dataset.id] = parseAmt(i.value) || 0; });
  const delPlans = $("#rs-plans").checked, delCon = $("#rs-contacts").checked;
  saveFile(`kasa-defteri-yedek-${TODAY}-sifirlama-oncesi.json`, JSON.stringify(snapshotData(), null, 1), "application/json"); // güvenlik yedeği
  const ops = S.txns.map(t => ({ type: "delete", col: "txns", id: t.id }));
  if (delPlans) S.plans.forEach(p => ops.push({ type: "delete", col: "plans", id: p.id }));
  if (delCon) S.contacts.forEach(c => ops.push({ type: "delete", col: "contacts", id: c.id }));
  const accs = S.accounts.map(a => { const o = { ...a, opening: Math.round((bal[a.id] ?? 0) * 100) / 100, openingDate: TODAY }; RESET_FIELDS.forEach(k => delete o[k]); return o; });
  accs.forEach(a => { const { id, ...d } = a; ops.push({ type: "set", col: "accounts", id, data: d }); });
  const n = S.txns.length, msg = (n ? `${n} işlem silindi · ` : "") + "hesaplar yeni bakiyelerle başladı";
  if (live()) { const ok = await safe(() => batchWrite(ops), msg); if (!ok) return; Drive.dirty(); }
  else { S.txns = []; if (delPlans) S.plans = []; if (delCon) S.contacts = []; S.accounts = accs; saveDemo(); toast(msg); }
  ls.set("kd-gmail-done", "{}"); SMSP = null; closeSheet(); render();
}
function accountPanel() {
  if (mode === "demo") {
    openSheet("Deneme modu", `<div class="form"><p style="margin:0">Firebase ayarları yapılmadığı için kayıtlar yalnızca bu cihazda tutuluyor. <b>firebase-config.js</b> dosyasını doldurduğunda Google ile giriş, anlık senkron ve Drive yedeği açılır.</p>
      <div class="foot" style="justify-content:flex-start"><button class="btn" data-act="export-json">Yedek dosyası indir</button><button class="btn" data-act="import">Yedek dosyasından yükle</button><button class="btn" data-act="reset">İşlemleri sıfırla</button><button class="btn" data-act="mobile-toggle">📱 Mobil görünüm: ${isMobileView() ? "açık" : "kapalı"}</button><button class="btn" data-act="side-toggle">📑 Soldaki hesap listesi: ${ls.get("kd-side") === "0" ? "kapalı" : "açık"}</button></div></div>`);
    return;
  }
  openSheet("Hesabım", `<div class="form">
    <div style="display:flex;gap:12px;align-items:center">${user.photoURL ? `<img src="${esc(user.photoURL)}" alt="" width="44" height="44" style="border-radius:50%" referrerpolicy="no-referrer">` : ""}<div><b>${esc(user.displayName || "")}</b><div class="muted" style="font-size:.88rem">${esc(user.email || "")}</div></div></div>
    <p class="muted" style="margin:0;font-size:.88rem">Bu Google hesabıyla girdiğin tüm cihazlarda aynı kayıtları görürsün.</p>
    <div class="foot" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn" data-act="export-json">Yedek dosyası indir</button><button class="btn" data-act="import">Yedek dosyasından yükle</button><button class="btn" data-act="reset">İşlemleri sıfırla</button><button class="btn" data-act="mobile-toggle">📱 Mobil görünüm: ${isMobileView() ? "açık" : "kapalı"}</button><button class="btn" data-act="side-toggle">📑 Soldaki hesap listesi: ${ls.get("kd-side") === "0" ? "kapalı" : "açık"}</button>${isMobileView() ? `<span style="display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap"><span class="muted" style="font-size:.85rem">Yazı boyutu:</span>${ZOOMS.map(([k, l]) => `<button class="btn small" data-zoom="${k}" aria-pressed="${zoomKey() === k}">${l}</button>`).join("")}</span>` : ""}<button class="btn" data-act="cats">Kategoriler</button><button class="btn" data-act="rates">Kurlar</button><button class="btn" data-act="claude-link">🤖 Claude bağlantısı: ${Bridge.key() ? "açık" : "kapalı"}</button></div>
    ${Bridge.key() ? `<p class="small-note" style="margin:0">Açıkken Claude, senin istediğin ekstre ve kayıtları uygulamaya bırakır; uygulama açıkken kendi içe aktarmasıyla ekler (tekrarlar atlanır). Claude'un okuyabilmesi için bakiyeler ve son 6 ayın işlemlerinden bir özet paylaşılır.${Bridge.err ? ` <span class="neg">Son hata: ${esc(Bridge.err)}</span>` : ""}</p>` : ""}
    <div class="foot"><span></span><div class="r"><button class="btn danger" data-act="signout">Çıkış yap</button></div></div></div>`);
}
function ratesPanel() {
  const used = [...new Set(S.accounts.map(accAsset).filter(c => c !== "TRY"))];
  const list = ui.ratesAll ? ASSETS.filter(x => x[0] !== "TRY").map(x => x[0]) : used;
  const body = `<div class="form" id="ratesPanel">
    <p style="margin:0">Döviz ve altın hesapların bu kurlarla TL'ye çevrilir (alış fiyatı). Kaynak: Truncgil Finans${RATES.date ? ` · son güncelleme <b>${esc(RATES.date)}</b>` : ""}.</p>
    ${RATES.failed ? `<p class="neg" style="margin:0;font-size:.88rem">Canlı kurlar şu an alınamadı. Son bilinen ya da elle girdiğin kurlar kullanılıyor.</p>` : ""}
    <div class="tbl-wrap"><table><thead><tr><th>Varlık</th><th class="r">Canlı kur</th><th>Elle kur (isteğe bağlı)</th></tr></thead><tbody>
    ${list.map(c => `<tr><td>${esc(assetOf(c)[1])} <span class="muted">/ ${esc(unitOf(c))}</span></td><td class="r num">${RATES.auto[c] ? money(RATES.auto[c]) : "—"}</td>
      <td><input class="mrate" data-code="${c}" inputmode="decimal" style="max-width:150px" value="${RATES.manual[c] ? amtStr(RATES.manual[c]) : ""}" placeholder="boş = canlı"></td></tr>`).join("") || `<tr><td colspan="3" class="muted">Döviz ya da altın hesabın yok.</td></tr>`}
    </tbody></table></div>
    <div class="foot" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn primary" type="button" data-act="rates-save">Elle kurları kaydet</button><button class="btn" type="button" data-act="rates-refresh">Canlı kurları yenile</button>
      <button class="btn ghost" type="button" data-act="rates-all">${ui.ratesAll ? "Sadece kullandıklarım" : "Tüm varlıkları göster"}</button></div></div>`;
  if ($("#ratesPanel")) $("#ratesPanel").outerHTML = body; else openSheet("Kurlar", body);
}
function saveManualRates() {
  const m = { ...RATES.manual };
  document.querySelectorAll(".mrate").forEach(i => { const v = parseAmt(i.value); if (v > 0) m[i.dataset.code] = v; else delete m[i.dataset.code]; });
  RATES.manual = m; ls.set("kd-manual-rates", JSON.stringify(m));
  if (live()) fb.fs.setDoc(metaRef(), { manualRates: m }, { merge: true }).catch(e => toast(failMsg(e)));
  toast("Kurlar kaydedildi"); render(); ratesPanel();
}
const CM = { type: "gider", edit: null };
function catManager() {
  const o = catsObj(), list = o[CM.type];
  const cnt = n => S.txns.filter(t => catKind(t.type) === CM.type && t.category === n).length;
  const body = `<div class="form" id="catPanel">
    <div class="seg" role="group"><button type="button" data-cm-type="gider" aria-pressed="${CM.type === "gider"}">Gider kategorileri</button><button type="button" data-cm-type="gelir" aria-pressed="${CM.type === "gelir"}">Gelir kategorileri</button></div>
    <form class="f2" data-kind="cm-add" style="align-items:end"><label>Yeni ${CM.type} kategorisi<input id="cm-new" placeholder="Örn. Araç, Çocuk, One More"></label><button class="btn primary" type="submit">Ekle</button></form>
    <div class="list">${list.map((c, i) => `<div style="border-top:1px solid var(--line);padding:10px 2px;display:grid;gap:8px">
      ${CM.edit && CM.edit.i === i && CM.edit.k === "ren" ? `<form class="f2" data-kind="cm-ren" data-i="${i}" style="align-items:end"><label>Yeni ad<input id="cm-ren" value="${esc(c.n)}"></label><div style="display:flex;gap:6px"><button class="btn primary small" type="submit">Kaydet</button><button class="btn small" type="button" data-cm-cancel>Vazgeç</button></div></form>`
      : `<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap"><b>${esc(c.n)} <span class="muted" style="font-weight:400;font-size:.8rem">${cnt(c.n)} işlem</span></b>
        <span style="display:flex;gap:4px;flex-wrap:wrap"><button class="btn small" type="button" data-cm-addsub="${i}">+ Alt</button><button class="btn small" type="button" data-cm-ren="${i}">Adını değiştir</button><button class="btn small danger" type="button" data-cm-del="${i}">Sil</button></span></div>`}
      ${c.s.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap">${c.s.map((s, j) => `<span class="pill acc" style="display:inline-flex;gap:6px;align-items:center;font-size:.8rem">${esc(s)}<button type="button" class="btn ghost small" style="padding:0 2px;min-height:0" data-cm-delsub="${i}|${j}" aria-label="${esc(s)} alt kategorisini sil">✕</button></span>`).join("")}</div>` : ""}
      ${CM.edit && CM.edit.i === i && CM.edit.k === "sub" ? `<form class="f2" data-kind="cm-sub" data-i="${i}" style="align-items:end"><label>Alt kategori adı<input id="cm-sub" placeholder="Örn. Elektrik"></label><div style="display:flex;gap:6px"><button class="btn primary small" type="submit">Ekle</button><button class="btn small" type="button" data-cm-cancel>Vazgeç</button></div></form>` : ""}
    </div>`).join("")}</div>
    <p class="small-note" style="margin:0">Bir kategoriyi silmek geçmiş işlemleri silmez; sadece listeden kaldırır. Adını değiştirince eski işlemler de yeni ada taşınır.</p></div>`;
  if ($("#catPanel")) $("#catPanel").outerHTML = body; else openSheet("Kategoriler", body);
  if (CM.edit) setTimeout(() => $("#cm-ren,#cm-sub")?.focus(), 30);
}
function cmSubmit(f) {
  const o = JSON.parse(JSON.stringify(catsObj())), list = o[CM.type], k = f.dataset.kind, i = +f.dataset.i;
  if (k === "cm-add") { const n = $("#cm-new").value.trim(); if (!n) return; if (list.some(c => c.n.toLocaleLowerCase("tr") === n.toLocaleLowerCase("tr"))) { toast("Bu kategori zaten var."); return; } list.push({ n, s: [] }); saveCats(o); toast(`"${n}" eklendi`); }
  else if (k === "cm-sub") { const n = $("#cm-sub").value.trim(); if (!n) return; if (!list[i].s.includes(n)) list[i].s.push(n); CM.edit = null; saveCats(o); }
  else if (k === "cm-ren") {
    const n = $("#cm-ren").value.trim(), old = list[i].n; if (!n || n === old) { CM.edit = null; return catManager(); }
    list[i].n = n; CM.edit = null; saveCats(o);
    const tx = S.txns.filter(t => catKind(t.type) === CM.type && t.category === old), pl = S.plans.filter(p => catKind(p.dir) === CM.type && p.category === old);
    tx.forEach(t => put("txns", { ...t, category: n })); pl.forEach(p => put("plans", { ...p, category: n }));
    toast(`"${old}" → "${n}"${tx.length + pl.length ? ` · ${tx.length + pl.length} kayıt güncellendi` : ""}`);
  }
  catManager();
}
function drivePanel() {
  const d = Drive;
  const body = `<div class="form" id="drivePanel">
    <p style="margin:0">Her değişiklikten birkaç saniye sonra tüm kayıtların Google Drive'ındaki <b>${DRIVE_FOLDER}</b> klasörüne <b>${DRIVE_FILE}</b> olarak kaydedilir. Tek bir dosya tutulur ve her seferinde güncellenir.</p>
    <dl class="kv"><dt>Durum</dt><dd>${d.state === "ok" ? '<span class="pos">Bağlı</span>' : d.state === "busy" ? '<span style="color:var(--warn)">' + esc(d.msg || "Çalışıyor") + "</span>" : d.state === "need" ? (d.lastBackup && Date.now() - new Date(d.lastBackup) < 24 * 3600e3 ? '<span class="pos">Yedek güncel</span> <span class="muted">· yeni değişiklikler bir sonraki yedekte Drive\'a gider</span>' : '<span style="color:var(--warn)">Son yedek 1 günden eski. Aşağıdan tek dokunuşla yedekle.</span>') : d.state === "err" ? '<span class="neg">' + esc(d.msg) + "</span>" : "Kapalı"}</dd>
    <dt>Son yedek</dt><dd>${d.lastBackup ? tfmt.format(new Date(d.lastBackup)) : "Henüz yok"}</dd>
    ${d.fileId ? `<dt>Dosya</dt><dd><a href="https://drive.google.com/file/d/${esc(d.fileId)}/view" target="_blank" rel="noopener" style="color:var(--accent)">Drive'da aç</a></dd>` : ""}</dl>
    <div class="foot" style="justify-content:flex-start;flex-wrap:wrap">
      <button class="btn primary" data-act="drive-save" ${d.busy ? "disabled" : ""}>Şimdi Drive'a yedekle</button>
      <span id="restoreSlot"><button class="btn" data-act="drive-restore">Drive'dan geri yükle</button></span>
    </div>
    <p class="muted" style="margin:0;font-size:.82rem">Kayıtların her zaman bulutta (Firebase) anlık olarak saklanır; Drive'daki dosya ek bir yedektir. Google, tarayıcıdan verilen Drive iznini güvenlik gereği 1 saatte bir sona erdirdiği için uygulama Drive yedeğini açık olduğu sürede otomatik alır, sonra günde bir hatırlatır.</p></div>`;
  if ($("#drivePanel")) $("#drivePanel").outerHTML = body; else openSheet("Google Drive yedeği", body);
}

/* ---------- banka ekstresi içe aktarma ---------- */
let imp = null;
const impCatOptions = (type, sel) => { const out = []; const names = [...new Set([...catNames(type), ...CATS[catKind(type)]])]; for (const c of names) { out.push([c, c]); for (const s of subsOf(type, c)) out.push([c + "|" + s, c + " › " + s]); } if (sel && !out.some(o => o[0] === sel)) out.push([sel, sel.replace("|", " › ")]); return out.map(([v, l]) => `<option value="${esc(v)}" ${v === sel ? "selected" : ""}>${esc(l)}</option>`).join(""); };
function openImport(accountId) {
  if (!S.accounts.length) { toast("Önce bankan için bir hesap ekle."); return accountForm(); }
  const accId = accountId || (acc(ls.get("kd-imp-acc")) ? ls.get("kd-imp-acc") : S.accounts[0].id);
  imp = { accountId: accId };
  openSheet("Banka ekstresi içe aktar", `<div class="form">
    <p style="margin:0">İnternet veya mobil bankacılıktan <b>hesap hareketlerini PDF, Excel ya da CSV</b> olarak indir, sonra burada seç. <b>Ekran görüntüsü</b> ya da ekrandan/kâğıttan <b>çektiğin fotoğraf</b> da olur (birden fazla seçebilirsin). Kayıtlar eklenmeden önce sana gösterilir.</p>
    <label>Hangi hesabın ekstresi?<select id="imp-acc">${accOpts(accId)}</select></label>
    <div class="f2"><button class="btn primary" type="button" data-act="imp-pick" style="justify-content:center;padding:12px">Dosya / görsel seç</button>
    <button class="btn primary" type="button" data-act="imp-cam" style="justify-content:center;padding:12px">📷 Fotoğraf çek</button></div>
    <input type="file" id="camFile" accept="image/*" capture="environment" hidden>
    <details class="small-note"><summary>Ekrandan ya da kâğıttan fotoğraf çekerken</summary>
      <p>Telefonu ekrana <b>dik ve düz</b> tut, hareket listesi kadrajı doldursun. <b>Parlama ve yansıma</b> olmasın (ekran parlaklığını biraz kıs, ışığı arkana al). Netleşmesi için yazıya dokun. Uzun listeyi birkaç fotoğrafta çek; her birini ayrı ekleyebilirsin. Okunan tutarları eklemeden önce kontrol edip düzeltebilirsin.</p></details>
    <button class="btn" type="button" data-act="gmail" style="justify-content:center;padding:12px">✉ Gmail'deki ekstrelerden seç</button>
    <input type="file" id="stmtFile" multiple accept="image/*,.pdf,.xlsx,.xls,.csv,.txt,.ods,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" hidden>
    ${S.txns.some(t => t.importKey) ? `<button class="btn ghost small" type="button" data-act="imports" style="justify-self:start;padding-left:0">Yüklediğin ekstreler · yanlış yüklemeyi geri al</button>` : ""}
    <details class="small-note"><summary>Ekstreyi nereden indiririm?</summary>
      <p>Çoğu bankada: <b>Hesaplarım → hesabı seç → Hesap hareketleri → tarih aralığı → İndir / Excel</b>. Mobil uygulamada bulamazsan internet şubesinden indir. PDF de olur; taranmış (fotoğraf) PDF'ler okunamaz. Şifreli PDF'te şifre sorulur.</p></details>
  </div>`);
}
async function readStatement(file, password) {
  try {
    const files = Array.isArray(file) ? file : [file]; file = files[0];
    const img = files.every(f => IMP.isImage(f));
    toast(img ? "Görsel okunuyor… (ilk seferde okuyucu indirilir, 10-20 sn sürebilir)" : "Dosya okunuyor…");
    imp.file = file;
    let lastP = -1; const prog = p => { const k = Math.round(p * 100); if (k - lastP >= 5) { lastP = k; toast(`Görsel okunuyor… %${k}`); } };
    const rows = img && files.length > 1 ? await IMP.imagesToRows(files, prog) : await IMP.fileToRows(file, password, prog);
    if (img) { try { (imp.imgUrls || []).forEach(u => URL.revokeObjectURL(u)); } catch (_) { } imp.imgUrls = files.map(f => URL.createObjectURL(f)); }
    imp.ocr = img;
    if (img) file = { name: files.length > 1 ? `${files.length} ekran görüntüsü` : file.name };
    if (!rows || !rows.length) { toast("Dosyada okunabilir satır yok."); return; }
    setupImp(rows, file);
    clearTimeout(tt); $("#toastRoot").innerHTML = ""; renderImport();
  } catch (e) {
    if (e instanceof IMP.PdfPasswordError) { clearTimeout(tt); $("#toastRoot").innerHTML = ""; return askPdfPassword(e.wrong); }
    toast((e && e.message) || "Dosya okunamadı.");
  }
}
// okunan satırlardan içe aktarma önizlemesini kurar (ekransız da çalışır: Gmail otomatik içe aktarma)
function setupImp(rows, file) {
    let hIdx = IMP.detectHeader(rows);
    if (hIdx < 0) hIdx = 0;
    const headers = (rows[hIdx] || []).map(h => String(h ?? "").trim());
    const sig = IMP.headerSignature(headers);
    let map = null; try { map = JSON.parse(ls.get("kd-map:" + sig) || "null"); } catch (e) { }
    if (!map) { map = IMP.guessMapping(headers, rows.slice(hIdx + 1)); const ex = IMP.extract(rows, hIdx, map); if (acc(imp.accountId)?.kind === "kredi kartı" && ex.length && ex.filter(x => x.amount > 0).length > ex.length * 0.6) map.invert = true; }
    Object.assign(imp, { fileName: file.name, rows, hIdx, headers, sig, map, fixOpening: false, edits: {}, unitFor: null, unitMode: null, tradeAcc: tradeAccDefault(acc(imp.accountId)) });
    imp.meta = rows.meta || null;
    imp.ids = [...new Set([...(rows.ids || IMP.statementIds(rows.slice(0, 15).map(r => (r || []).join(" ")).join("\n"))), ...IMP.statementIds("", file && file.name)])];
    if (imp.meta && isCredit(acc(imp.accountId))) { if (imp.meta.limit) imp.limit = imp.meta.limit; if (imp.meta.cutDay) imp.cut = imp.meta.cutDay; }
    buildImpItems();
}
function askPdfPassword(wrong) {
  openSheet("Şifreli PDF", `<form class="form" id="pdfPwForm" data-kind="pdfpw">
    <p style="margin:0">Bu ekstre şifreli. Bankanın e-ekstre şifresini gir. Genellikle T.C. kimlik numaranın bir kısmı ya da doğum tarihindir; bankanın e-postasında yazar.</p>
    ${wrong ? `<p class="neg" style="margin:0">Şifre yanlış, tekrar dene.</p>` : ""}
    <label>PDF şifresi<input id="pdf-pw" type="password" autocomplete="off" required></label>
    <p class="small-note" style="margin:0">Şifre sadece bu dosyayı açmak için kullanılır; hiçbir yere kaydedilmez.</p>
    <div class="foot"><span></span><div class="r"><button type="button" class="btn" data-close>Vazgeç</button><button class="btn primary" type="submit">Aç</button></div></div></form>`);
  setTimeout(() => $("#pdf-pw")?.focus(), 50);
}
// Döviz/altın hesabına ekstre: tutar hesap biriminde mi (gr, adet, $) yoksa TL mi?
function impUnitSetup() {
  const a = acc(imp.accountId), code = accAsset(a), m = imp.map, H = (imp.headers || []).map(h => IMP.up(h));
  if (code === "TRY") return { code, mode: "unit" };
  if (imp.unitFor !== code) { // yeni dosya / hesap: otomatik karar
    imp.unitFor = code;
    const amtH = H[m.mode === "split" ? m.debit : m.amount] || "";
    const qc = m.qtyCol >= 0 && m.qtyCol !== m.amount && m.qtyCol !== m.debit && m.qtyCol !== m.credit ? m.qtyCol : -1;
    if (qc >= 0) imp.unitMode = "col";
    else if (/\b(TL|TRY)\b/.test(amtH)) imp.unitMode = "tl";
    else {
      const ex = IMP.extract(imp.rows, imp.hIdx, m, { qty: true }).map(x => Math.abs(x.amount)).sort((x, y) => x - y);
      const med = ex.length ? ex[Math.floor(ex.length / 2)] : 0, grp = assetOf(code)[3], u = unitOf(code);
      imp.unitMode = grp !== "Para" && med > (u === "adet" ? 20 : 100) ? "tl" : "unit";
    }
  }
  return { code, mode: imp.unitMode || "unit" };
}
// TL tutarı hesap birimine çevir: önce açıklamadaki miktar (3 GR), yoksa güncel kur
function tlToUnit(tl, desc, code) {
  const d = IMP.qtyFromDesc(desc), r = rateOf(code) || 0;
  const qty = d || (r ? Math.round(tl / r * 1000) / 1000 : 0);
  return { qty, price: qty ? Math.round(tl / qty * 100) / 100 : r, fromDesc: !!d };
}
const TRADE_RX = /\b(ALIS|ALIM|SATIS|SATIM|BOZDUR|DONUSUM|ALTIN AL|DOVIZ AL|DOVIZ SAT|ALTIN SAT)/;
function tradeAccDefault(a) { const t = S.accounts.filter(x => accAsset(x) === "TRY" && !isCredit(x)); return (t.find(x => groupOf(x) === groupOf(a)) || t[0] || {}).id || ""; }
function buildImpItems() {
  const U = impUnitSetup(), m = imp.map;
  let ext = IMP.extract(imp.rows, imp.hIdx, m, U.code === "TRY" ? {} : { qty: U.mode === "unit", qtyCol: U.mode === "col" ? m.qtyCol : -1 });
  if (imp.edits) ext = ext.map(x => imp.edits[x.row] != null ? { ...x, amount: imp.edits[x.row], edited: true } : x); // elle düzeltilen tutarlar
  if (U.code !== "TRY" && U.mode !== "unit") ext = ext.map(x => {
    const sg = x.amount < 0 ? -1 : 1, tl = Math.abs(x.amount);
    if (U.mode === "col" && x.q) return { ...x, amount: sg * x.q, tl, price: Math.round(tl / x.q * 100) / 100 };
    const c = tlToUnit(tl, x.rawDesc || x.desc, U.code); if (!c.qty) return null;
    return { ...x, amount: sg * c.qty, tl, price: c.price, est: !c.fromDesc, balance: null };
  }).filter(Boolean);
  const learned = {};
  const byContact = {};
  S.txns.slice().sort((a, b) => a.date < b.date ? -1 : 1).forEach(t => {
    if (t.type === "transfer" || !t.category) return;
    if (t.note && !/^Diğer (gider|gelir)$/.test(t.category)) learned[IMP.learnKey(t.note)] = t.category + (t.sub ? "|" + t.sub : "");
    if (t.contactId) byContact[t.contactId + "|" + t.type] = t.category;
  });
  const keys = new Set(S.txns.map(t => t.importKey).filter(Boolean));
  const occ = {};
  const contacts = S.contacts.filter(c => c.name && c.name.length >= 4).map(c => ({ id: c.id, n: IMP.up(c.name) }));
  const seenInst = [], acNow = imp.accountId, usedMan = new Set();
  const mainK = new Set(ext.filter(x => !IMP.feeBase(x.desc)).map(x => x.date + "|" + Math.abs(x.amount).toFixed(2) + "|" + IMP.learnKey(x.desc)));
  imp.items = ext.map(x => {
    const base = `${imp.accountId}|${x.date}|${x.amount}|${IMP.learnKey(x.desc)}`;
    occ[base] = (occ[base] || 0) + 1;
    const key = base + "|" + occ[base];
    const type = x.amount > 0 ? "gelir" : "gider", amt = Math.abs(x.amount);
    const exact = keys.has(key);
    const maybe = !exact && S.txns.some(t => t.date === x.date && (t.accountId === imp.accountId && t.type === type && Math.abs(t.amount - amt) < 0.01
      || t.type === "transfer" && (type === "gider" && t.accountId === imp.accountId && Math.abs(t.amount - amt) < 0.01 || type === "gelir" && t.toAccountId === imp.accountId && Math.abs((t.toAmount ?? t.amount) - amt) < 0.01)));
    const D = IMP.up(x.desc), ct = contacts.find(c => D.includes(c.n));
    const isCard = acc(imp.accountId)?.kind === "kredi kartı";
    const od = acc(imp.accountId)?.openingDate; // sıfırlamadan önceki hareketler başlangıç bakiyesinin içinde
    if (od && x.date < od) return { ...x, key, type, amt, dup: "önce", sel: false, cat: "", contactId: "" };
    const fb0 = IMP.feeBase(x.desc);
    if (fb0 && x.amount < 0 && mainK.has(x.date + "|" + amt.toFixed(2) + "|" + IMP.learnKey(fb0))) return { ...x, key, type, amt, dup: "ücret", sel: false, cat: "Banka masrafı", contactId: "" };
    if (isCard && ((x.amount > 0 && /ODEME|ÖDEME|TESEKKUR|TEŞEKKÜR|PAYMENT|HESAPTAN/i.test(IMP.up(x.desc))) || /TESEKKUR|TEŞEKKÜR|ÖDEMENİZ|ODEMENIZ/.test(IMP.up(x.desc)))) {
      return { ...x, amount: Math.abs(x.amount), key, type: "gelir", amt, dup: "kart", sel: false, cat: "Diğer gelir", contactId: "" };
    }
    if (U.code !== "TRY" && TRADE_RX.test(D)) return { ...x, key, type, amt, dup: exact ? "var" : maybe ? "olası" : "", sel: !exact && !maybe, cat: type === "gelir" ? "Diğer gelir" : "Diğer gider", contactId: "", trade: true, tl: x.tl || Math.round(amt * (x.price || rateOf(U.code) || 0) * 100) / 100 };
    let cat = IMP.ownMove(x.desc, mySurname()) ? MOVE_CAT : IMP.guessCategory(x.desc, x.amount, learned);
    if (ct && /^Diğer/.test(cat) && byContact[ct.id + "|" + type]) cat = byContact[ct.id + "|" + type];
    if (!cat.includes("|")) { const sg = IMP.guessSub(x.desc); if (sg && subsOf(type, cat).includes(sg)) cat += "|" + sg; }
    // elle girilmiş (ekstresiz) kayıt: aynı gün, yakın tutar → ekstredeki kayıt onun yerine geçer (çift sayılmaz, açıklama ve doğru tutar gelir)
    const man = !exact ? S.txns.find(t => t.accountId === acNow && !t.importKey && t.type === type && !usedMan.has(t.id) && (t.date === x.date && Math.abs(t.amount - amt) <= Math.max(5, amt * 0.15) || t.src === "sms" && Math.abs(diffDays(t.date, x.date)) <= 3 && Math.abs(t.amount - amt) < 0.01)) : null; // elle ya da SMS'ten girilmiş
    const mc = man && man.category && !/^Diğer/.test(man.category) ? man.category : "", gc = /^Diğer/.test(cat) ? "" : cat.split("|")[0];
    if (man && mc && gc && mc !== gc && !(man.note || "").trim()) { // kategori çelişiyor: otomatik değiştirme, kullanıcı karar versin
      usedMan.add(man.id); return { ...x, key, type, amt, dup: "elle?", sel: false, manAmt: man.amount, manCat: mc, cat, contactId: ct ? ct.id : "" };
    }
    if (man) { usedMan.add(man.id); return { ...x, key, type, amt, dup: "elle", sel: true, replaceId: man.id, manAmt: man.amount, cat: man.category && !/^Diğer/.test(man.category) && man.category !== "Transfer" ? man.category + (man.sub ? "|" + man.sub : "") : cat, contactId: man.contactId || (ct ? ct.id : "") }; }
    const item = { ...x, key, type, amt, dup: exact ? "var" : maybe ? "olası" : "", sel: !exact && !maybe, cat, contactId: ct ? ct.id : "" };
    const ii = isCard && type === "gider" && !exact ? instInfo(x.desc) : null;
    if (ii) { // ekstredeki taksit satırı → tek bir taksitli alışveriş
      const per = amt, buy = addMonths(x.date, -(ii.k - 1)), near = d => Math.abs(diffDays(d, buy)) <= 45;
      const legacy = S.txns.some(t => t.accountId === acNow && !instN(t) && t.type === "gider" && Math.abs(t.amount - per) < 0.01 && (instInfo(t.note) || {}).n === ii.n);
      if (legacy) return { ...item, instPart: ii };
      const have = S.txns.find(t => t.accountId === acNow && instN(t) === ii.n && Math.abs(t.amount / ii.n - per) < 1.01 && near(t.date)) || seenInst.find(s => s.n === ii.n && Math.abs(s.per - per) < 1.01 && near(s.date));
      if (have) return { ...item, dup: "taksit", sel: false, instPart: ii };
      const total = ii.total && Math.abs(ii.total / ii.n - per) < 1.01 ? ii.total : Math.round(per * ii.n * 100) / 100;
      seenInst.push({ n: ii.n, per, date: buy });
      const clean = x.desc.replace(/\s*[\d.]+,\d{2}\s*TL['’]?\s*L[İIiı]K\s+İŞLEM.*$/i, "").replace(/\s*TAKS[İIiı]T\S*\s*:?\s*\d{1,2}\s*\/\s*\d{1,2}|\s*\d{1,2}\s*\/\s*\d{1,2}\s*\.?\s*TAKS\S*/gi, "").trim() || x.desc;
      return { ...item, desc: clean, amount: -total, amt: total, date: buy, inst: ii.n, instPart: ii, instPer: per };
    }
    return item;
  });
}
function impBalanceInfo() {
  const it = imp.items.filter(x => x.balance != null); if (!it.length) return null;
  const desc = it.length > 1 && it[0].date > it[it.length - 1].date;
  const maxD = it.reduce((m, x) => x.date > m ? x.date : m, "");
  const sameDay = it.filter(x => x.date === maxD);
  const latest = desc ? sameDay[0] : sameDay[sameDay.length - 1];
  const a = acc(imp.accountId); if (!a) return null;
  const after = balanceOf(a) + sum(imp.items.filter(x => x.sel), x => x.amount + (x.replaceId ? (x.type === "gider" ? x.manAmt : -x.manAmt) : 0));
  return { bank: latest.balance, after, diff: Math.round((latest.balance - after) * 100) / 100, date: latest.date };
}
function renderImport() {
  const m = imp.map, H = imp.headers;
  const colOpts = (sel, blank) => `<option value="-1">${blank || "— yok —"}</option>` + H.map((h, i) => `<option value="${i}" ${+sel === i ? "selected" : ""}>${esc(h || `Sütun ${i + 1}`)}</option>`).join("");
  const items = imp.items, sel = items.filter(x => x.sel);
  const inc = sum(sel.filter(x => x.amount > 0), x => x.amount), exp = sum(sel.filter(x => x.amount < 0), x => -x.amount);
  const dates = items.map(x => x.date).sort();
  const bi = impBalanceInfo(), IC = accAsset(acc(imp.accountId));

  const dupN = items.filter(x => x.dup && x.dup !== "kart").length;
  const body = `<div class="form" id="impPanel">
    <p style="margin:0"><b>${esc(imp.fileName)}</b> · ${esc(acc(imp.accountId)?.name || "")}<br><span class="muted" style="font-size:.88rem">${items.length ? `${items.length} hareket bulundu · ${dshort(dates[0])} – ${dshort(dates[dates.length - 1])}` : "Hareket bulunamadı. Aşağıdan sütunları kontrol et."}${dupN ? ` · ${dupN} tanesi zaten kayıtlı olabilir` : ""}</span></p>
    <details ${items.length ? "" : "open"}><summary style="cursor:pointer;font-weight:600">Sütun eşleştirme ${items.length ? `<span class="pill pos">otomatik bulundu</span>` : `<span class="pill warn">kontrol et</span>`}</summary>
      <div class="form" style="margin-top:10px">
        <div class="f2"><label>Başlık satırı<input id="imp-h" type="number" min="1" max="${imp.rows.length}" value="${imp.hIdx + 1}"></label>
        <label>Tarih<select id="imp-date">${colOpts(m.date)}</select></label></div>
        <div class="f2"><label>Açıklama<select id="imp-desc">${colOpts(m.desc)}</select></label>
        <label>Tutar biçimi<select id="imp-mode">${opt([["signed", "Tek sütun (+ / −)"], ["split", "Ayrı Borç ve Alacak sütunları"], ["dir", "Tutar + Borç/Alacak (B/A) sütunu"]], m.mode)}</select></label></div>
        <div class="f2">${m.mode === "split" ? `<label>Borç (çıkan)<select id="imp-debit">${colOpts(m.debit)}</select></label><label>Alacak (giren)<select id="imp-credit">${colOpts(m.credit)}</select></label>`
      : `<label>Tutar<select id="imp-amount">${colOpts(m.amount)}</select></label>${m.mode === "dir" ? `<label>B/A sütunu<select id="imp-dir">${colOpts(m.dir)}</select></label>` : `<label>Bakiye (isteğe bağlı)<select id="imp-bal">${colOpts(m.balance)}</select></label>`}`}</div>
        <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="imp-inv" style="width:auto" ${m.invert ? "checked" : ""}> Gelir ve giderleri ters çevir <span class="muted">(kredi kartı ekstrelerinde harcamalar artı görünüyorsa)</span></label>
        <p class="small-note" style="margin:0">Bu eşleştirme bu bankanın dosyaları için hatırlanır.</p>
      </div></details>
    ${(() => { const code = accAsset(acc(imp.accountId)); if (code === "TRY") return ""; const u = unitOf(code), est = items.filter(x => x.est).length;
      return `<div style="display:grid;gap:8px;border:1px solid var(--line);border-radius:10px;padding:12px">
      <label>Ekstredeki tutarlar hangi birimde?<select id="imp-unit">${opt([["unit", `${u} — hesabın kendi birimi`], ["tl", `TL — ${u} olarak çevir`], ...(imp.map.qtyCol >= 0 && ![imp.map.amount, imp.map.debit, imp.map.credit].includes(imp.map.qtyCol) ? [["col", `Miktar sütunu (${esc(imp.headers[imp.map.qtyCol] || "")}) + TL tutar`]] : [])], imp.unitMode || "unit")}</select></label>
      ${items.some(x => x.trade) ? `<label>Alış / satışlar hangi TL hesabından?<select id="imp-trade"><option value="">— Transfer yapma, gelir/gider say —</option>${S.accounts.filter(x => accAsset(x) === "TRY" && !isCredit(x)).map(x => `<option value="${esc(x.id)}" ${x.id === imp.tradeAcc ? "selected" : ""}>${esc(accName(x))}</option>`).join("")}</select></label>
      <p class="small-note" style="margin:0">${items.filter(x => x.trade).length} alış/satış satırı TL hesabıyla <b>transfer</b> olarak kaydedilir: alışta TL hesabından para çıkar, ${esc(unitOf(code))} bu hesaba girer. Gelir/gider raporlarını şişirmez. O TL hesabının ekstresini sonra yüklersen bu satırlar "olası tekrar" diye işaretlenir.</p>` : ""}
      <p class="small-note" style="margin:0">Hesap ${esc(assetOf(code)[1])} cinsinden; işlemler <b>${u}</b> olarak kaydedilir. ${imp.unitMode === "tl" ? `Miktar açıklamada yazıyorsa (ör. "3 GR") o alınır, yazmıyorsa güncel kurla (1 ${u} = ${money(rateOf(code) || 0)}) hesaplanır${est ? `; <b>${est} satır kurla tahmin edildi</b>, kontrol et` : ""}.` : imp.unitMode === "col" ? "Miktar ilgili sütundan, alış fiyatı TL tutardan alınır." : `Tutarlar ${u} değil de TL ise yukarıdan "TL" seç.`}</p></div>`; })()}
    ${(() => { const m = accountForIds(imp.ids); if (m && m.id !== imp.accountId) return `<div class="notice warn" style="margin:0"><span><b>Bu ekstre başka bir hesaba ait görünüyor:</b> ${esc(accName(m))} (${(imp.ids || []).filter(i => (m.ids || []).includes(i)).map(idLabel).join(", ")}).</span><button class="btn small primary" type="button" data-act="imp-switch" data-acc="${esc(m.id)}">O hesaba aktar</button></div>`;
      if (imp.ids && imp.ids.length && !(acc(imp.accountId)?.ids || []).some(i => imp.ids.includes(i))) return `<p class="small-note" style="margin:0">Ekstrede bulunan kimlik: <b>${imp.ids.map(idLabel).join(", ")}</b>. Eklediğinde bu hesaba kaydedilir; sonraki ekstreler (otomatik içe aktarma dahil) bununla doğru hesaba gider.</p>`; return ""; })()}
    ${isCredit(acc(imp.accountId)) ? `<div style="display:grid;gap:8px;border:1px solid var(--line);border-radius:10px;padding:12px">
      <b style="font-size:.92rem">Kart limiti</b>
      <div class="f2"><label>Toplam limit (₺)<input id="imp-limit" inputmode="decimal" value="${imp.limit != null ? amtStr(imp.limit) : acc(imp.accountId).limit ? amtStr(acc(imp.accountId).limit) : ""}" placeholder="Örn. 90.000"></label>
      <label>Bankadaki güncel kalan limit (₺)<input id="imp-avail" inputmode="decimal" value="${imp.avail != null ? amtStr(imp.avail) : ""}" placeholder="Örn. 37.253,42"></label></div>
      <div class="f2"><label>Dönem içi harcamalar (₺)<input id="imp-spent" inputmode="decimal" value="${imp.spent != null && !isNaN(imp.spent) ? amtStr(imp.spent) : ""}" placeholder="Örn. 48.534,82"></label>
      <label>Hesap kesim günü<input id="imp-cut" inputmode="numeric" value="${imp.cut || acc(imp.accountId).cutDay || ""}" placeholder="Örn. 15"></label></div>
      ${imp.meta && (imp.meta.limit || imp.meta.cutDay || imp.meta.debt != null) ? `<p class="small-note" style="margin:0;color:var(--pos)">Ekstreden okundu: ${[imp.meta.limit ? "kart limiti " + money0(imp.meta.limit) : "", imp.meta.cutDay ? "kesim günü " + imp.meta.cutDay : "", imp.meta.debt != null ? "dönem borcu " + money(imp.meta.debt) : "", imp.meta.minPay != null ? "asgari " + money(imp.meta.minPay) : "", imp.meta.dueDate ? "son ödeme " + dshort(imp.meta.dueDate) : ""].filter(Boolean).join(" · ")}</p>` : ""}
      <p class="small-note" style="margin:0">Yazarsan kartın borcu bankadaki rakama sabitlenir; ekstredeki geçmiş harcamalar limiti ikinci kez düşürmez, sadece analizde kullanılır.</p></div>` : ""}
    ${bi && !isCredit(acc(imp.accountId)) ? `<div class="notice ${Math.abs(bi.diff) < 0.01 ? "" : "warn"}" style="margin:0"><span>${Math.abs(bi.diff) < 0.01 ? `<b>Bakiye tutuyor.</b> Bankadaki bakiye (${dshort(bi.date)}) ile uygulamadaki bakiye aynı: <b class="num">${fmtAsset(bi.bank, IC)}</b>` : `<b>Bakiye farkı var.</b> Bankada <b class="num">${fmtAsset(bi.bank, IC)}</b>, içe aktarma sonrası uygulamada <b class="num">${fmtAsset(bi.after, IC)}</b> olacak (fark ${IC === "TRY" ? signed(bi.diff) : fmtAsset(bi.diff, IC)}).<br><label style="display:flex;gap:8px;align-items:center;margin-top:6px;color:var(--ink);font-size:.9rem"><input type="checkbox" id="imp-fix" style="width:auto" ${imp.fixOpening ? "checked" : ""}> Açılış bakiyesini düzelterek eşitle (${fmtAsset((+acc(imp.accountId).opening || 0) + bi.diff, IC)})</label>`}</span></div>` : ""}
    ${imp.ocr && items.length ? `<div class="notice warn" style="margin:0;display:block"><b>Görselden okundu, tutarları kontrol et.</b> Yanlış okunan tutarın üstüne dokunup düzelt (başına − gider, + gelir). Çıkan paranın işareti görseldeki kırmızı/yeşil renkten anlaşılır.
      ${(imp.imgUrls || []).length ? `<details style="margin-top:8px"><summary style="cursor:pointer;font-weight:600">Görseli göster</summary><div style="display:grid;gap:8px;margin-top:8px;max-height:60vh;overflow:auto">${imp.imgUrls.map(u => `<img src="${u}" alt="Ekstre görseli" style="width:100%;border:1px solid var(--line);border-radius:8px">`).join("")}</div></details>` : ""}</div>` : ""}
    ${impAnalysis(sel)}
    ${items.length ? `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <label style="display:flex;gap:8px;align-items:center;font-size:.88rem"><input type="checkbox" id="imp-all" style="width:auto" ${sel.length === items.length ? "checked" : ""}> Tümünü seç</label>
      <span class="num" style="font-size:.88rem"><span class="pos">+${fmtAsset(inc, IC)}</span> · <span class="neg">−${fmtAsset(exp, IC)}</span></span></div>
    <div class="list" style="max-height:48vh;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:0 8px">
      ${items.slice(0, 600).map((x, i) => `<div class="row" style="grid-template-columns:auto minmax(0,1fr) auto;opacity:${x.sel ? 1 : .55}">
        <input type="checkbox" class="imp-sel" data-i="${i}" ${x.sel ? "checked" : ""} style="width:auto" aria-label="Seç">
        <div style="min-width:0"><div class="t" style="font-size:.9rem;font-weight:500">${esc(x.desc || "(açıklama yok)")}</div>
          <div class="m">${dshort(x.date)}${x.dup ? ` · <span style="color:var(--warn)">${x.dup === "var" ? "zaten eklendi" : x.dup === "önce" ? `başlangıç bakiyesinden (${dshort(acc(imp.accountId)?.openingDate)}) önce: bakiyede zaten var` : x.dup === "ücret" ? "taksit ücret satırı alışveriş tutarıyla okunmuş: eklenmez" : x.dup === "kart" ? "kart ödemesi: gelir değil, bankadan karta transfer olarak gir" : x.dup === "taksit" ? `${x.instPart.k}/${x.instPart.n}. taksit: alışveriş zaten kayıtlı` : x.dup === "elle" ? `elle girdiğin ${money(x.manAmt)} kaydın yerine geçer` : x.dup === "elle?" ? `elle girdiğin ${money(x.manAmt)} (${esc(x.manCat)}) kaydınla aynı olabilir` : "olası tekrar"}</span>` : ""}${x.inst ? ` · <span class="pill acc">${x.inst} taksit · aylık ${money(x.instPer)}</span> <span class="muted">(ekstrede ${x.instPart.k}/${x.inst}. taksit)</span>` : ""}${x.contactId ? ` · ${esc(con(x.contactId)?.name || "")}` : ""}</div>
          ${x.trade && imp.tradeAcc ? `<span class="pill acc" style="margin-top:4px;display:inline-block">⇄ ${x.amount > 0 ? "←" : "→"} ${esc(accName(acc(imp.tradeAcc)) || "")}</span>` : `<select class="imp-cat" data-i="${i}" style="margin-top:4px;padding:4px 6px;font-size:.82rem;width:auto;max-width:100%">${impCatOptions(x.type, x.cat)}</select>`}</div>
        <div class="amt ${x.amount > 0 ? "pos" : "neg"}" style="font-size:.92rem;text-align:right">${imp.ocr && !x.trade ? `<input class="imp-amt num ${x.amount > 0 ? "pos" : "neg"}" data-i="${i}" inputmode="decimal" value="${x.amount > 0 ? "+" : "−"}${nf2.format(x.amt)}" aria-label="Tutar" style="width:118px;text-align:right;padding:4px 6px;font-size:.9rem${x.edited ? ";border-color:var(--accent)" : ""}">` : `${x.amount > 0 ? "+" : "−"}${fmtAsset(x.amt, IC)}`}${IC !== "TRY" ? `<div class="muted" style="font-size:.74rem;font-weight:400">${x.tl ? money(x.tl) : "≈ " + money(x.amt * (rateOf(IC) || 0))}${x.est ? " · kurla" : ""}</div>` : ""}</div></div>`).join("")}
    </div>${items.length > 600 ? `<p class="small-note">İlk 600 satır gösteriliyor; hepsi eklenecek.</p>` : ""}` : ""}
    <div class="foot"><button type="button" class="btn" data-act="import-stmt">Başka dosya</button><div class="r"><button type="button" class="btn" data-close>Vazgeç</button>
      <button type="button" class="btn primary" data-act="imp-commit" ${sel.length || imp.fixOpening ? "" : "disabled"}>${sel.length} işlemi ekle</button></div></div>
  </div>`;
  if ($("#impPanel")) { const sc = $("#impPanel .list")?.scrollTop; $("#impPanel").outerHTML = body; if (sc && $("#impPanel .list")) $("#impPanel .list").scrollTop = sc; }
  else openSheet("Ekstreyi kontrol et", body);
}
function impAnalysis(sel) {
  if (accAsset(acc(imp.accountId)) !== "TRY") return "";
  const ex = sel.filter(x => x.amount < 0); if (ex.length < 2) return "";
  const tot = sum(ex, x => x.amt), by = {}, merch = {};
  ex.forEach(x => { const c = x.cat.split("|")[0]; by[c] = (by[c] || 0) + x.amt; const k = IMP.learnKey(x.desc) || x.desc; (merch[k] = merch[k] || { n: 0, v: 0, d: x.desc }).n++; merch[k].v += x.amt; });
  const cats = Object.entries(by).sort((a, b) => b[1] - a[1]), mx = cats[0][1];
  const top = Object.values(merch).sort((a, b) => b.v - a.v).slice(0, 5);
  const unk = by["Diğer gider"] || 0;
  return `<details class="panel" style="padding:12px" ${ui.impAnalysisOpen === false ? "" : "open"} id="impAn"><summary style="cursor:pointer;font-weight:600">Harcama analizi · ${money(tot)} · ${ex.length} harcama</summary>
    <div class="bars" style="margin-top:10px">${cats.map(([c, v]) => `<div class="bar"><span>${esc(c)}</span><div class="track"><div class="fill" style="width:${(v / mx * 100).toFixed(1)}%;background:var(--neg)"></div></div><span class="num">${money0(v)} <span class="muted">%${Math.round(v / tot * 100)}</span></span></div>`).join("")}</div>
    <div class="dhead" style="padding-left:0"><span>En çok harcanan yerler</span></div>
    <div style="display:grid;gap:4px;font-size:.86rem">${top.map(m => `<div style="display:flex;justify-content:space-between;gap:10px"><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(m.d)}${m.n > 1 ? ` <span class="muted">×${m.n}</span>` : ""}</span><span class="num neg">${money0(m.v)}</span></div>`).join("")}</div>
    ${unk ? `<p class="small-note" style="margin:8px 0 0">${money0(unk)} tutarındaki harcama tanınamadı ("Diğer gider"). Aşağıdan kategorisini seçersen uygulama sonraki ekstrelerde hatırlar.</p>` : ""}
  </details>`;
}
function impMapChanged() {
  const g = id => { const el = $(id); return el ? +el.value : undefined; };
  const m = imp.map;
  const h = g("#imp-h"); if (h && h - 1 !== imp.hIdx && h >= 1 && h <= imp.rows.length) { imp.hIdx = h - 1; imp.headers = (imp.rows[imp.hIdx] || []).map(x => String(x ?? "").trim()); imp.sig = IMP.headerSignature(imp.headers); Object.assign(m, IMP.guessMapping(imp.headers, imp.rows.slice(imp.hIdx + 1))); }
  else {
    for (const [id, k] of [["#imp-date", "date"], ["#imp-desc", "desc"], ["#imp-amount", "amount"], ["#imp-debit", "debit"], ["#imp-credit", "credit"], ["#imp-dir", "dir"], ["#imp-bal", "balance"]]) { const v = g(id); if (v !== undefined) m[k] = v; }
    const inv = $("#imp-inv"); if (inv) m.invert = inv.checked;
    const mode = $("#imp-mode")?.value; if (mode && mode !== m.mode) { m.mode = mode; if (mode === "split") { m.debit = m.debit >= 0 ? m.debit : m.amount; } }
  }
  buildImpItems(); renderImport();
}
async function commitImport(silent) {
  const sel = imp.items.filter(x => x.sel), bi = impBalanceInfo();
  const code = accAsset(acc(imp.accountId)), batchId = uid8(), batchAt = new Date().toISOString();
  const txs = sel.map(x => { const [category, sub] = x.cat.split("|"); const t = { id: uid8(), type: x.type, amount: x.amt, date: x.date, category, sub: sub || "", accountId: imp.accountId, contactId: x.contactId || "", note: x.desc.slice(0, 140), importKey: x.key, importId: batchId, importFile: (imp.fileName || "").slice(0, 80), importAt: batchAt }; if (x.inst) t.inst = x.inst; if (code !== "TRY") { t.rate = x.price || rateOf(code); if (x.tl) t.tlAmount = x.tl; }
    if (x.trade && imp.tradeAcc && acc(imp.tradeAcc)) { // alış: TL hesabından → bu hesaba; satış: bu hesaptan → TL hesabına
      Object.assign(t, { type: "transfer", category: "Transfer", sub: "", importAcc: imp.accountId }); delete t.rate;
      if (x.amount > 0) Object.assign(t, { accountId: imp.tradeAcc, toAccountId: imp.accountId, amount: x.tl, toAmount: x.amt });
      else Object.assign(t, { accountId: imp.accountId, toAccountId: imp.tradeAcc, amount: x.amt, toAmount: x.tl });
    }
    return t; });
  const a = acc(imp.accountId), fix = imp.fixOpening && bi && Math.abs(bi.diff) >= 0.01 ? Math.round(((+a.opening || 0) + bi.diff) * 100) / 100 : null;
  if (fix != null) txs.forEach(t => { t.importPrevOpening = +a.opening || 0; });
  let accUpd = null;
  if (isCredit(a)) {
    const L = parseAmt($("#imp-limit")?.value), A = parseAmt($("#imp-avail")?.value);
    if (L > 0 || ($("#imp-avail")?.value && A >= 0)) {
      accUpd = { ...a, limit: L > 0 ? L : (+a.limit || 0) };
      if ($("#imp-avail")?.value && A >= 0 && accUpd.limit > 0) Object.assign(accUpd, creditAnchor(a.id, accUpd.limit, A));
    }
    const M = imp.meta;
    if (M && M.debt != null && (M.stmtDate || M.dueDate) && (!a.stmtDate || (M.stmtDate || "") >= a.stmtDate)) { // ekstredeki dönem borcu, asgari, son ödeme
      accUpd = accUpd || { ...a }; Object.assign(accUpd, { stmtDebt: M.debt, stmtDate: M.stmtDate || TODAY, dueDate: M.dueDate || addDays(M.stmtDate || TODAY, 10) }); if (M.minPay != null) accUpd.minPay = M.minPay; else delete accUpd.minPay;
    }
    const SP = parseAmt($("#imp-spent")?.value), CD = parseInt($("#imp-cut")?.value, 10);
    if (($("#imp-spent")?.value && SP >= 0) || (CD >= 1 && CD <= 31)) {
      accUpd = accUpd || { ...a };
      if (CD >= 1 && CD <= 31) accUpd.cutDay = CD;
      if ($("#imp-spent")?.value && SP >= 0) Object.assign(accUpd, spentAnchor(a.id), { syncSpent: SP });
    }
  }
  ls.set("kd-map:" + imp.sig, JSON.stringify(imp.map)); ls.set("kd-imp-acc", imp.accountId);
  const idOps = [];
  if (imp.ids && imp.ids.length) { // ekstre kimliklerini bu hesaba öğret, başka hesapta varsa oradan kaldır
    const have = accUpd ? accUpd.ids || a.ids || [] : a.ids || [], merged = [...new Set([...have, ...imp.ids])];
    if (merged.length !== have.length) accUpd = { ...(accUpd || a), ids: merged };
    S.accounts.filter(o => o.id !== a.id && (o.ids || []).some(i => imp.ids.includes(i))).forEach(o => { const { id, ...d } = { ...o, ids: o.ids.filter(i => !imp.ids.includes(i)) }; idOps.push({ type: "set", col: "accounts", id, data: clean(d) }); });
  }
  if (imp.gmailKey) { const d = gmailDone(); d[imp.gmailKey] = Date.now(); ls.set("kd-gmail-done", JSON.stringify(d)); }
  if (live()) {
    const ops = txs.map(t => { const { id, ...d } = t; return { type: "set", col: "txns", id, data: d }; });
    sel.filter(x => x.replaceId).forEach(x => ops.push({ type: "delete", col: "txns", id: x.replaceId }));
    ops.push(...idOps);
    if (fix != null) { const { id, ...d } = { ...a, opening: fix }; ops.push({ type: "set", col: "accounts", id, data: d }); }
    if (accUpd) { const { id, ...d } = accUpd; ops.push({ type: "set", col: "accounts", id, data: clean(d) }); }
    const ok = await safe(() => batchWrite(ops), `${txs.length} işlem eklendi${accUpd && accUpd.syncDate ? " · kalan limit sabitlendi" : ""}`);
    if (!ok) return; Drive.dirty();
  } else {
    const rm = new Set(sel.map(x => x.replaceId).filter(Boolean)); S.txns = S.txns.filter(t => !rm.has(t.id));
    idOps.forEach(o => { const x = acc(o.id); if (x) x.ids = o.data.ids; });
    S.txns.push(...txs); if (fix != null) a.opening = fix; if (accUpd) Object.assign(a, accUpd); saveDemo(); render(); toast(`${txs.length} işlem eklendi${accUpd && accUpd.syncDate ? " · kalan limit sabitlendi" : ""}`);
  }
  if (silent) { imp = null; render(); return true; }
  imp = null; closeSheet(); ui.tab = "islemler"; ls.set("kd-tab", "islemler"); render();
}

function submitForm(f) {
  const kind = f.dataset.kind, id = f.dataset.id; const v = s => (f.querySelector(s)?.value || "").trim();
  if (["txn", "plan", "complete"].includes(kind)) { const n = parseAmt(v("#f-amount")); if (!(n > 0)) { toast("Geçerli bir tutar gir (örn. 1.250,50)."); return; } }
  if (kind === "rename-group") {
    const nn = v("#f-gname"); if (!nn) return;
    const list = accountGroups().find(g => g.name === id)?.list || [];
    list.forEach(x => put("accounts", { ...x, group: nn }));
    toast(`${list.length} hesap "${nn}" grubuna taşındı`); closeSheet(); return;
  }
  if (kind === "txn") {
    const type = v("#f-type"); const o = { id: id || uid8(), type, amount: parseAmt(v("#f-amount")), date: v("#f-date"), accountId: v("#f-acc"), note: v("#f-note") };
    const code = accAsset(acc(o.accountId));
    if (type === "transfer") {
      o.toAccountId = v("#f-to"); o.category = "Transfer"; o.contactId = ""; if (o.toAccountId === o.accountId) { toast("Çıkış ve giriş hesabı farklı olmalı."); return; }
      const c2 = accAsset(acc(o.toAccountId));
      if (c2 !== code) { const r1 = rateOf(code), r2 = rateOf(c2); const ta = parseAmt(v("#f-toamt")) || (r1 && r2 ? Math.round(o.amount * r1 / r2 * 1000) / 1000 : null); if (!(ta > 0)) { toast("Giriş miktarını yaz."); return; } o.toAmount = ta; }
    } else {
      const c = resolveCat(f, type); if (!c) { toast("Yeni kategorinin adını yaz."); return; }
      o.category = c.category; o.sub = c.sub; o.contactId = v("#f-con");
      if (code !== "TRY") o.rate = parseAmt(v("#f-rate")) || rateOf(code) || null;
      const fc = $("#f-cur") && !$("#f-cur").hidden ? v("#f-cur") : code;
      if (fc && fc !== code) { // döviz işlem: hesaba hesabın biriminde yazılır, orijinal tutar ve kur saklanır
        const fa = o.amount, live = rateOf(fc) / (rateOf(code) || 1), r = parseAmt(v("#f-fxrate")) || live, exact = parseAmt(v("#f-fxacc"));
        if (!(fa > 0)) { toast("Tutarı yaz."); return; }
        if (!(exact > 0) && !(r > 0)) { toast("Kuru ya da hesaptan düşen tutarı yaz."); return; }
        o.amount = exact > 0 ? exact : Math.round(fa * r * 100) / 100;
        o.fx = { cur: fc, amt: fa, rate: Math.round(o.amount / fa * 10000) / 10000, ...(exact > 0 ? { exact: true } : {}) };
        if (code !== "TRY") delete o.rate;
      }
      const n = type === "gider" && isCredit(acc(o.accountId)) ? +v("#f-inst") || 1 : 1; if (n > 1) o.inst = n;
    }
    ls.set("kd-last-acc", o.accountId);
    const old = S.txns.find(x => x.id === id); if (old && old.planId) o.planId = old.planId;
    if (old) for (const k of ["importKey", "importId", "importFile", "importAt", "importAcc", "tlAmount", "billId", "billMonth"]) if (old[k] != null && o[k] == null) o[k] = old[k];
    if (f.dataset.bill) { const [bi, bm] = f.dataset.bill.split("|"); o.billId = bi; o.billMonth = bm; } // ekstre bağlantısı korunur
    put("txns", o); toast(id ? "İşlem güncellendi" : "İşlem kaydedildi"); closeSheet();
    if (old && o.type !== "transfer" && (old.category !== o.category || (old.sub || "") !== (o.sub || ""))) setTimeout(() => offerBulk(o, old.category), 60);
  } else if (kind === "plan") {
    const old = S.plans.find(x => x.id === id);
    const c = resolveCat(f, v("#f-dir")); if (!c) { toast("Yeni kategorinin adını yaz."); return; }
    const o = { ...(old || {}), id: id || uid8(), dir: v("#f-dir"), amount: parseAmt(v("#f-amount")), due: v("#f-due"), contactId: v("#f-con"), category: c.category, sub: c.sub, repeat: v("#f-rep"), remind: +v("#f-remind") >= 0 ? +v("#f-remind") : 3, note: v("#f-note"), status: old?.status || "bekliyor" };
    put("plans", o); toast(id ? "Vade güncellendi" : "Vade eklendi"); closeSheet();
  } else if (kind === "bill") {
    const [c, sb = ""] = v("#b-cat").split("|"), day = Math.min(31, Math.max(1, parseInt(v("#b-day"), 10) || 1));
    const arr = billsArr(), old = arr.find(x => x.id === id) || {};
    const o = { ...old, id: id || uid8(), name: v("#b-name"), cat: c, sub: sb, day, amount: parseAmt(v("#b-amount")) || 0, noEst: !!document.querySelector("#b-noest")?.checked, freq: v("#b-freq"), month: +v("#b-month") || 1, accountId: v("#b-acc"), remind: +v("#b-remind") || 0, match: v("#b-match"), start: old.start || mAdd(TODAY.slice(0, 7), -12), created: old.created || TODAY };
    if (!o.name) { toast("Ad gir."); return; }
    const i = arr.findIndex(x => x.id === o.id); if (i >= 0) arr[i] = o; else arr.push(o);
    saveBills(arr); toast(id ? "Güncellendi" : `${o.name} eklendi`); closeSheet(); return;
  } else if (kind === "cardsync") {
    const card = acc(id), L = parseAmt(v("#f-limit")), A = parseAmt(v("#f-avail")), SP = parseAmt(v("#f-spent")), FU = parseAmt(v("#f-futinst"));
    if (!card) return; if (!(L > 0)) { toast("Toplam limiti yaz."); return; } if (!(A >= 0) || !v("#f-avail")) { toast("Kullanılabilir limiti yaz."); return; } if (A > L) { toast("Kullanılabilir limit toplam limitten büyük olamaz."); return; }
    const o = { ...card, limit: L, ...creditAnchor(card.id, L, A) };
    if (v("#f-spent") !== "" && SP >= 0) Object.assign(o, spentAnchor(card.id), { syncSpent: SP }); else for (const k of ["syncSpent", "spentDate", "spentIds"]) delete o[k];
    if (v("#f-futinst") !== "" && FU >= 0) { o.futInst = FU; o.futInstDate = TODAY; } else { delete o.futInst; delete o.futInstDate; }
    const ST = parseAmt(v("#f-stmt")); if (v("#f-stmt") !== "" && ST >= 0) { o.stmtDebt = ST; o.stmtDate = TODAY; o.minPay = ST * minRate(card); delete o.dueDate; }
    put("accounts", o); toast(`${accName(card)} bankayla eşitlendi · borç ${money(L - A)}`); closeSheet(); return;
  } else if (kind === "cardpay") {
    const card = acc(id), from = v("#f-from"), amount = parseAmt(v("#f-amount"));
    if (!card || !acc(from)) { toast("Hesap seç."); return; }
    if (!(amount > 0)) { toast("Ödenecek tutarı yaz."); return; }
    put("txns", { id: uid8(), type: "transfer", accountId: from, toAccountId: card.id, amount, date: v("#f-date") || TODAY, category: "Transfer", note: `${accName(card)} kart ödemesi` });
    if ($("#f-remember")?.checked && card.payFrom !== from) put("accounts", { ...card, payFrom: from });
    toast(`${money(amount)} ödeme kaydedildi · ${accName(acc(from))} → ${accName(card)}`); closeSheet(); return;
  } else if (kind === "vapid") {
    const k = v("#f-vapid").trim(); meta.vapidKey = k;
    if (live()) fb.fs.setDoc(metaRef(), { vapidKey: k }, { merge: true }).catch(e => toast(failMsg(e)));
    closeSheet(); pushToken().then(ok => { toast(ok ? "Web Push açık: uygulama kapalıyken de bildirim gelecek" : k ? "Anahtar kaydedildi; bildirim izni ver ya da sayfayı yenile" : "Web Push kapatıldı"); render(); }); return;
  } else if (kind === "gmacc") {
    const P = ui.gmailPending; if (!P) return; const accId = v("#gm-acc");
    try { const m = JSON.parse(ls.get("kd-gmail-acc") || "{}"); m[P.pat] = accId; ls.set("kd-gmail-acc", JSON.stringify(m)); } catch (e) { }
    imp = { accountId: accId, gmailKey: P.key }; ui.gmailPending = null; closeSheet(); readStatement(P.file); return;
  } else if (kind === "account") {
    const limit = parseAmt(v("#f-limit")), avail = parseAmt(v("#f-avail"));
    const o = { id: id || uid8(), ids: idsFromInput(v("#f-ids")), fav: !!$("#f-fav")?.checked, excl: !!$("#f-excl")?.checked, hide: !!$("#f-hide")?.checked, name: v("#f-name"), group: v("#f-group") || inferGroup(v("#f-name")) || (v("#f-kind") === "nakit" ? "Nakit" : ""), kind: v("#f-kind"), asset: v("#f-asset") || "TRY", opening: parseAmt(v("#f-open")) || 0 };
    if (isCredit(o)) {
      const old = old0(o.id) || {};
      o.limit = limit > 0 ? limit : 0;
      for (const k of ["syncBal", "syncDate", "syncIds", "limitSyncAt", "syncSpent", "spentDate", "spentIds"]) if (old[k] != null) o[k] = old[k];
      const cd = parseInt(v("#f-cut"), 10); o.cutDay = cd >= 1 && cd <= 31 ? cd : 0;
      for (const k of ["stmtDebt", "minPay", "dueDate", "stmtDate"]) if (old[k] != null) o[k] = old[k];
      const sd = parseAmt(v("#f-sdebt")), mp = parseAmt(v("#f-minpay")), du = v("#f-due");
      if (v("#f-sdebt") !== "" && sd >= 0 && (sd !== +old.stmtDebt || !old.stmtDate)) { o.stmtDebt = sd; o.stmtDate = o.cutDay ? lastCut(o.cutDay) : TODAY; }
      if (v("#f-minpay") !== "" && mp >= 0) o.minPay = mp; else if (v("#f-minpay") === "") delete o.minPay;
      const mr = +v("#f-minrate"); if (mr > 0) o.minRate = mr; else delete o.minRate;
      const dd = parseInt(v("#f-dueday"), 10); if (dd >= 1 && dd <= 31) o.dueDay = dd;
      o.payRemind = +v("#f-payremind"); if (v("#f-payfrom")) o.payFrom = v("#f-payfrom");
      const fi = parseAmt(v("#f-futinst")); if (v("#f-futinst") !== "" && fi >= 0) { if (fi !== +old.futInst) o.futInstDate = TODAY; else o.futInstDate = old.futInstDate || TODAY; o.futInst = fi; } else { delete o.futInst; delete o.futInstDate; }
      if (du) { o.dueDate = du; if (!o.stmtDate && o.stmtDebt) o.stmtDate = o.cutDay ? lastCut(o.cutDay) : TODAY; }
      const sp = parseAmt(v("#f-spent")); if (v("#f-spent") !== "" && sp >= 0) Object.assign(o, spentAnchor(o.id), { syncSpent: sp });
      if (limit > 0 && avail >= 0 && v("#f-avail") !== "") {
        Object.assign(o, creditAnchor(o.id, limit, avail));
        setTimeout(() => toast(`Kart borcu ${money(limit - avail)}, kalan limit ${money(avail)} olarak eşitlendi`), 50);
      }
    }
    ui.newGroup = ""; ui.newKind = "";
    if (!o.name) { toast("Hesap adı gir."); return; }
    put("accounts", o); toast(id ? "Hesap güncellendi" : "Hesap eklendi"); closeSheet();
  } else if (kind === "contact") {
    const o = { id: id || uid8(), name: v("#f-name"), kind: v("#f-kind"), phone: v("#f-phone"), note: v("#f-note") };
    if (!o.name) { toast("Cari adı gir."); return; }
    put("contacts", o); toast(id ? "Cari güncellendi" : "Cari eklendi"); closeSheet();
  } else if (kind === "complete") {
    const p = S.plans.find(x => x.id === id); if (!p) return closeSheet();
    const date = v("#f-date"), amount = parseAmt(v("#f-amount"));
    const accId = v("#f-acc"), code = accAsset(acc(accId)), r = rateOf(code) || 1;
    const tx = { id: uid8(), type: p.dir === "tahsilat" ? "gelir" : "gider", amount: code === "TRY" ? amount : Math.round(amount / r * 1000) / 1000, date, category: p.category || "Diğer", sub: p.sub || "", accountId: accId, contactId: p.contactId || "", note: p.note || "", planId: p.id };
    if (code !== "TRY") tx.rate = r;
    put("txns", tx);
    put("plans", { ...p, status: "tamam", doneDate: date, paidAmount: amount });
    if (p.repeat === "aylık") { const { doneDate, paidAmount, ...rest } = p; put("plans", { ...rest, id: uid8(), due: addMonths(p.due, 1), status: "bekliyor" }); }
    toast(p.dir === "tahsilat" ? "Tahsilat kaydedildi" : "Ödeme kaydedildi"); closeSheet();
  }
}
function deleteFromForm(f, btn) {
  if (btn.dataset.armed !== "1") { btn.dataset.armed = "1"; btn.textContent = "Silmeyi onayla"; return; }
  const kind = f.dataset.kind, id = f.dataset.id;
  if (kind === "account" && S.txns.some(t => t.accountId === id || t.toAccountId === id)) { toast("Bu hesapta işlem var. Önce işlemleri sil veya başka hesaba taşı."); return; }
  remove({ txn: "txns", plan: "plans", account: "accounts", contact: "contacts" }[kind], id); toast("Silindi"); closeSheet();
}

/* ---------- events ---------- */
let installEvt = null;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; renderNotice(); });
window.addEventListener("appinstalled", () => { installEvt = null; renderNotice(); toast("Kasa Defteri yüklendi"); });
window.addEventListener("online", () => { renderChips(); if (live()) Drive.dirty(); });
window.addEventListener("offline", renderChips);
document.addEventListener("visibilitychange", () => { if (!document.hidden && iso(new Date()) !== TODAY) render(); });

document.addEventListener("click", async e => {
  const el = e.target.closest("button,[data-edit-txn],[data-sel-txn],[data-edit-plan],[data-edit-account],[data-open-account],[data-an-scope],[data-rep-scope],[data-show-contact],[data-batch],[data-bill-edit],[data-side-sec],[data-side-ftype],[data-side-facc],.overlay");
  if (!el) return;
  if (el.id === "ov" && e.target === el) return closeSheet();
  const d = el.dataset;
  if (d.tab) { ui.tab = d.tab; ui.accView = null; ls.set("kd-tab", d.tab); closeSheet(); render(); window.scrollTo({ top: 0 }); return; }
  if (d.fav) { const a = acc(d.fav); if (!a) return; put("accounts", { ...a, fav: !a.fav }); toast(a.fav ? `${a.name} favorilerden çıktı` : `⭐ ${a.name} favorilere eklendi`); return; }
  if (d.sideSec != null) { SEC[ui.tab] = d.sideSec; if (ui.tab === "hesaplar") ui.accView = null; render(); window.scrollTo({ top: 0 }); return; }
  if (d.sideFtype != null) { ui.ftype = d.sideFtype; render(); window.scrollTo({ top: 0 }); return; }
  if (d.sideFacc != null) { ui.facc = d.sideFacc; render(); window.scrollTo({ top: 0 }); return; }
  if (d.openAccount) { if (!acc(d.openAccount)) return; ui.tab = "hesaplar"; ls.set("kd-tab", "hesaplar"); ui.accView = d.openAccount; ui.accQ = ""; ui.accType = ""; closeSheet(); render(); window.scrollTo({ top: 0 }); return; }
  if (d.accPer) { ui.accPer = d.accPer; return render(); }
  if (d.zoom) { ls.set("kd-zoom", d.zoom); applyMobile(); el.parentNode.querySelectorAll("[data-zoom]").forEach(b => b.setAttribute("aria-pressed", b === el)); return; }
  if (d.rs) { el.parentNode.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b === el)); document.querySelectorAll(".rs-bal").forEach(i => { const a = acc(i.dataset.id); i.value = d.rs === "zero" || (d.rs === "cards" && isCredit(a)) ? "0" : amtStr(Math.round(balanceOf(a) * 100) / 100) || "0"; }); return; }
  if (d.cardSync) { const a = acc(d.cardSync); if (a) cardSyncForm(a); return; }
  if (d.cardPay) { const a = acc(d.cardPay); if (a) cardPayForm(a); return; }
  if (d.payamt) { $("#f-amount").value = amtStr(+d.payamt); el.parentNode.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b === el)); return; }
  if (d.accType != null && el.closest("#accDetail")) { ui.accType = d.accType; return render(); }
  if (d.anScope) { setScope(d.anScope); if (ui.tab !== "ozet") { ui.tab = "ozet"; ls.set("kd-tab", "ozet"); } render(); const s = $("#anPanel"); if (s) s.scrollIntoView({ block: "start" }); return; }
  if (el.hasAttribute("data-close")) return closeSheet();
  if (el.hasAttribute("data-del")) { const f = el.closest("form"); if (f) deleteFromForm(f, el); return; }
  if (d.ttype) {
    const f = $("#frm"), cur = f.dataset.id ? S.txns.find(x => x.id === f.dataset.id) : null;
    const keep = { amount: parseAmt($("#f-amount").value), date: $("#f-date").value, accountId: $("#f-acc").value, note: $("#f-note").value };
    txnForm({ ...(cur || {}), ...keep, type: d.ttype }, d.ttype); return;
  }
  if (d.pdir) { $("#f-dir").value = d.pdir; el.parentNode.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b === el)); const w = $("#f-catwrap"); if (w) w.innerHTML = catFields(d.pdir); return; }
  if (d.pv) { ui.planView = d.pv; return render(); }
  if (d.period) { ui.period = d.period; ls.set("kd-repper", d.period); return render(); }
  if (d.repScope) { setScope(d.repScope); return render(); }
  if (d.complete) { const p = S.plans.find(x => x.id === d.complete); if (p) completeForm(p); return; }
  if (d.selTxn) { ui.sel.has(d.selTxn) ? ui.sel.delete(d.selTxn) : ui.sel.add(d.selTxn); const y = window.scrollY; render(); window.scrollTo({ top: y }); return; }
  if (d.editTxn) { const t = S.txns.find(x => x.id === d.editTxn); if (t) txnForm(t); return; }
  if (d.editPlan) { const p = S.plans.find(x => x.id === d.editPlan); if (p) planForm(p); return; }
  if (d.editAccount) { const a = acc(d.editAccount); if (a) accountForm(a); return; }
  if (d.editContact) { const c = con(d.editContact); if (c) contactForm(c); return; }
  if (d.showContact) { const c = con(d.showContact); if (c) contactDetail(c); return; }
  if (d.batch) return batchPanel(d.batch);
  if (d.an) { ui.anPeriod = d.an; ls.set("kd-anper", d.an); return render(); }
  if (d.cmType) { CM.type = d.cmType; CM.edit = null; return catManager(); }
  if (d.cmAddsub != null) { CM.edit = { i: +d.cmAddsub, k: "sub" }; return catManager(); }
  if (d.cmRen != null) { CM.edit = { i: +d.cmRen, k: "ren" }; return catManager(); }
  if (el.hasAttribute("data-cm-cancel")) { CM.edit = null; return catManager(); }
  if (d.cmDel != null) {
    if (el.dataset.armed !== "1") { el.dataset.armed = "1"; el.textContent = "Emin misin?"; return; }
    const o = JSON.parse(JSON.stringify(catsObj())); const n = o[CM.type][+d.cmDel].n; o[CM.type].splice(+d.cmDel, 1); saveCats(o); toast(`"${n}" listeden kaldırıldı`); return catManager();
  }
  if (d.cmDelsub) { const [i, j] = d.cmDelsub.split("|").map(Number); const o = JSON.parse(JSON.stringify(catsObj())); o[CM.type][i].s.splice(j, 1); saveCats(o); return catManager(); }
  if (d.toggleGroup) { let c = {}; try { c = JSON.parse(ls.get("kd-collapsed") || "{}"); } catch (e) { } c[d.toggleGroup] = !c[d.toggleGroup]; ls.set("kd-collapsed", JSON.stringify(c)); return render(); }
  if (d.newInGroup) { ui.newGroup = d.newInGroup; const gl = accountGroups().find(g => g.name === d.newInGroup); if (gl && gl.list.every(isCash)) ui.newKind = "nakit"; return accountForm(); }
  if (d.renameGroup) return renameGroup(d.renameGroup);
  if (d.groupExcl != null || d.groupHide != null) {
    const name = d.groupExcl ?? d.groupHide, k = d.groupExcl != null ? "excl" : "hide", g = accountGroups().find(x => x.name === name); if (!g) return;
    const val = k === "excl" ? !g.allEx : !g.allHide;
    const ops = g.list.map(a => { const { id, ...dd } = { ...a, [k]: val }; return { type: "set", col: "accounts", id, data: clean(dd) }; });
    if (live()) { if (!(await safe(() => batchWrite(ops)))) return; Drive.dirty(); } else { g.list.forEach(a => { a[k] = val; }); saveDemo(); render(); }
    toast(k === "excl" ? (val ? `${name}: toplamlara dahil edilmiyor` : `${name}: toplamlara dahil`) : (val ? `${name}: Özet'te gizlendi` : `${name}: Özet'te gösteriliyor`)); return;
  }
  if (d.gmailMsg) return gmailOpen(d.gmailMsg, d.gmailAtt, d.gmailName);
  if (d.billMonth) { ui.billMonth = d.billMonth; return render(); }
  if (d.billEdit) return billForm(billsArr().find(b => b.id === d.billEdit));
  if (d.billPreset) return billForm(null, d.billPreset);
  if (d.billPay) { const [bid, m] = d.billPay.split("|"), b = billsArr().find(x => x.id === bid); if (!b) return;
    return txnForm({ type: "gider", amount: billExpected(b, m) || "", accountId: (acc(b.accountId) && b.accountId) || defaultPayAcc(), category: b.cat, sub: b.sub, note: `${b.name} · ${mfmtL.format(pd(m + "-01"))}`, date: TODAY, billId: b.id, billMonth: m }, "gider"); }
  if (d.planFor) { planForm({ contactId: d.planFor, dir: "tahsilat" }); return; }
  if (el.id === "privBtn") { ui.priv = !ui.priv; ls.set("kd-priv", ui.priv ? "1" : "0"); ui.accView = null; closeSheet(); render(); window.scrollTo({ top: 0 }); return; }
  if (ui.priv && (el.id === "addBtn" || d.act)) { if (el.id === "addBtn" || !["signin", "signout", "install"].includes(d.act)) { toast("Veriler gizli. Göstermek için sağ üstteki göz simgesine dokun."); return; } }
  if (el.id === "addBtn") return newMenu();
  const a = d.act; if (!a) return;
  if (a === "signin") return signIn();
  if (a === "signout") return signOutNow();
  if (a === "account") return accountPanel();
  if (a === "claude-link") return Bridge.toggle();
  if (a === "install") { if (installEvt) { installEvt.prompt(); installEvt = null; renderNotice(); } return; }
  if (a === "new-gelir") return txnForm(null, "gelir");
  if (a === "new-gider" || a === "new-txn") return el.closest("#accDetail") && acc(ui.accView) ? txnForm({ type: "gider", accountId: ui.accView, date: TODAY }, "gider") : txnForm(null, "gider");
  if (a === "new-transfer") { if (S.accounts.length < 2) { toast("Transfer için en az iki hesap gerekli."); return; } return txnForm(null, "transfer"); }
  if (a === "new-plan") return planForm();
  if (a === "new-account") { ui.newKind = ""; ui.newGroup = ""; return accountForm(); }
  if (a === "new-cash") { ui.newKind = "nakit"; ui.newGroup = (accountGroups().find(g => g.list.every(isCash)) || {}).name || "Nakit"; return accountForm(); }
  if (a === "new-contact") return contactForm();
  if (a === "csv") return exportCsv();
  if (a === "imports") return importsPanel();
  if (a === "recat") { el.disabled = true; el.textContent = "Kategoriler tahmin ediliyor…"; await recategorize(); closeSheet(); return; }
  if (a === "bulk-apply") return bulkApply();
  if (a === "batch-del") return batchApply("del", el);
  if (a === "batch-move") return batchApply("move", el);
  if (a === "batch-unit") return batchApply("unit", el);
  if (a === "cats") { CM.edit = null; return catManager(); }
  if (a === "rates") return ratesPanel();
  if (a === "rates-save") return saveManualRates();
  if (a === "rates-refresh") { el.disabled = true; return fetchRates(true); }
  if (a === "rates-all") { ui.ratesAll = !ui.ratesAll; return ratesPanel(); }
  if (a === "sel-mode") { ui.selMode = !ui.selMode; ui.sel = new Set(); return render(); }
  if (a === "sel-all") { islemRows().forEach(t => ui.sel.add(t.id)); return render(); }
  if (a === "sel-none") { ui.sel = new Set(); return render(); }
  if (a === "sel-del") return selDelForm();
  if (a === "sel-del-ok") return selDelApply();
  if (a === "import-stmt") return openImport(el.dataset.acc || (imp && imp.accountId));
  if (a === "data-check") return dataCheckPanel();
  if (a === "bill-new") return billForm();
  if (a === "notif") return enableNotifications();
  if (a === "notif-test") return testNotification();
  if (a === "side-toggle") { ls.set("kd-side", ls.get("kd-side") === "0" ? "1" : "0"); applyMobile(); closeSheet(); render(); toast(ls.get("kd-side") === "0" ? "Hesap listesi kapalı" : document.documentElement.classList.contains("wide") ? "Hesap listesi açık" : "Hesap listesi geniş ekranda (yatay) görünür"); return; }
  if (a === "mobile-toggle") { ls.set("kd-mobile", isMobileView() ? "0" : "1"); applyMobile(); closeSheet(); render(); toast(isMobileView() ? "Mobil görünüm açık" : "Mobil görünüm kapalı"); return; }
  if (a === "reset") { if (!S.accounts.length) { toast("Sıfırlanacak hesap yok."); return; } return resetForm(); }
  if (a === "reset-go") { el.disabled = true; await resetTxns(); el.disabled = false; return; }
  if (a === "sms") return smsPanel(SMSP && SMSP.items.some(x => !x.bad && x.sel) ? undefined : "");
  if (a === "sms-read") return smsPanel($("#sms-text").value);
  if (a === "sms-commit") { el.disabled = true; const n = await smsCommit(SMSP.items); SMSP = null; closeSheet(); return; }
  if (a === "push-key") return pushKeyForm();
  if (a === "an-sel") return scopePicker();
  if (a === "an-sel-apply") { const ids = [...document.querySelectorAll(".sc-sel:checked")].map(i => i.value); if (!ids.length) { toast("En az bir hesap seç."); return; } ui.anSel = ids; ls.set("kd-ansel", JSON.stringify(ids)); setScope("sel"); closeSheet(); return render(); }
  if (a === "acc-back") { ui.accView = null; render(); window.scrollTo({ top: 0 }); return; }
  if (a === "bill-del") { if (el.dataset.armed !== "1") { el.dataset.armed = "1"; el.textContent = "Silmeyi onayla"; return; } saveBills(billsArr().filter(b => b.id !== el.dataset.id)); toast("Silindi"); return closeSheet(); }
  if (a === "dc-apply") return dataCheckApply(false);
  if (a === "dc-ignore") return dataCheckApply(true);
  if (a === "gmail") { Gmail.load(); gmailPanel(); if (Gmail.valid() && !Gmail.list && !Gmail.busy) Gmail.search(ls.get("kd-gmail-q") || GMAIL_Q); return; }
  if (a === "gmail-reauth") { if (await Gmail.authorize()) { GAuto.need = false; gmailAutoImport(true); } return; }
  if (a === "gmail-auth") { if (await Gmail.authorize()) { gmailPanel(); Gmail.search(ls.get("kd-gmail-q") || GMAIL_Q); } return; }
  if (a === "gmail-search") { const q = $("#gm-q").value.trim() || GMAIL_Q; ls.set("kd-gmail-q", q); return Gmail.search(q); }
  if (a === "gmail-reset-q") { ls.del("kd-gmail-q"); $("#gm-q").value = GMAIL_Q; return Gmail.search(GMAIL_Q); }
  if (a === "imp-switch") { imp.accountId = el.dataset.acc; imp.unitFor = null; buildImpItems(); renderImport(); toast(`Hesap: ${accName(acc(imp.accountId))}`); return; }
  if (a === "imp-pick") { imp.accountId = $("#imp-acc").value; $("#stmtFile").value = ""; $("#stmtFile").click(); return; }
  if (a === "imp-cam") { imp.accountId = $("#imp-acc").value; $("#camFile").value = ""; $("#camFile").click(); return; }
  if (a === "imp-commit") { el.disabled = true; el.textContent = "Ekleniyor…"; await commitImport(); return; }
  if (a === "export-json") return saveFile(`kasa-defteri-yedek-${TODAY}.json`, JSON.stringify(snapshotData(), null, 1), "application/json");
  if (a === "import") { $("#importFile").value = ""; $("#importFile").click(); return; }
  if (a === "seed") {
    if (mode === "demo") { S = buildSample(); saveDemo(); render(); return; }
    el.disabled = true; el.textContent = "Yükleniyor…"; if (!(await seedSample())) { el.disabled = false; el.textContent = "Örnek verilerle dene"; } return;
  }
  if (a === "wipe") { $("#wipeSlot").innerHTML = `<span style="display:inline-flex;gap:6px;flex-wrap:wrap"><button class="btn small danger" data-act="wipe-yes">Evet, hepsini sil</button><button class="btn small" data-act="wipe-no">Vazgeç</button></span>`; return; }
  if (a === "wipe-no") return renderNotice();
  if (a === "wipe-yes") { el.disabled = true; el.textContent = "Siliniyor…"; await wipeAll(); return; }
  if (a === "drive") return drivePanel();
  if (a === "drive-save") { clearTimeout(Drive.timer); await Drive.save(true); return; }
  if (a === "drive-restore") {
    if (mode === "demo") { toast("Drive yedeği için önce Firebase'i ayarla."); return; }
    if (!$("#restoreSlot")) { // boş ekrandan: doğrudan yükle
      el.disabled = true; try { const data = await Drive.download(); if (!data) { toast("Drive'da yedek bulunamadı."); } else await importData(data, "Drive yedeği"); } catch (err) { toast(Drive.errText(err)); } el.disabled = false; return;
    }
    $("#restoreSlot").innerHTML = `<span style="display:inline-flex;gap:6px;flex-wrap:wrap"><button class="btn danger" data-act="drive-restore-yes">Evet, Drive kopyasını yükle</button><button class="btn" data-act="drive-panel">Vazgeç</button></span>`; return;
  }
  if (a === "drive-panel") return drivePanel();
  if (a === "drive-restore-yes") {
    el.disabled = true; el.textContent = "Yükleniyor…";
    try { const data = await Drive.download(); if (!data) { toast("Drive'da yedek bulunamadı."); drivePanel(); return; } if (await importData(data, "Drive yedeği")) closeSheet(); }
    catch (err) { toast(Drive.errText(err)); drivePanel(); }
    return;
  }
});
document.addEventListener("submit", e => {
  e.preventDefault();
  if (/^cm-/.test(e.target.dataset.kind || "")) return cmSubmit(e.target);
  if (e.target.dataset.kind === "pdfpw") { const pw = $("#pdf-pw").value; if (imp && imp.file) { closeSheet(); readStatement(imp.file, pw); } return; }
  submitForm(e.target);
});
document.addEventListener("input", e => {
  if (e.target.id === "f-sms") {
    const t = e.target.value, M = IMP.statementMeta(t) || {}, ids = IMP.statementIds(t); let n = 0;
    if (M.debt != null) { $("#f-sdebt").value = amtStr(M.debt); n++; }
    if (M.minPay != null) { $("#f-minpay").value = amtStr(M.minPay); n++; if (M.debt && Math.abs(M.minPay - M.debt) < 0.01) $("#f-minrate").value = "1"; }
    if (M.dueDate) { $("#f-due").value = M.dueDate; n++; }
    if (ids.length) { const cur = idsFromInput($("#f-ids").value); $("#f-ids").value = [...new Set([...cur, ...ids])].map(idLabel).join(", "); }
    if (n) toast(`SMS'ten ${n} bilgi dolduruldu`);
  }
  if (["f-amount", "f-rate", "f-toamt", "f-inst", "f-fxrate", "f-fxacc"].includes(e.target.id) && $("#frm")?.dataset.kind === "txn") updateTxnUnits();
  if (e.target.id === "f-open") updateOpenConv();
  if (["f-limit", "f-avail", "f-spent", "f-futinst", "f-stmt"].includes(e.target.id) && $("#cs-prev")) return csPreview();
  if (["f-limit", "f-avail"].includes(e.target.id)) { const L = parseAmt($("#f-limit").value), A = parseAmt($("#f-avail").value), h = $("#f-avail-hint"); if (L > 0 && A >= 0 && $("#f-avail").value) h.innerHTML = `Kaydedince kart borcu <b>${money(L - A)}</b> olarak ayarlanacak (limitin %${Math.round((L - A) / L * 100)} kadarı kullanılmış).`; }
  if (e.target.id === "fq") { ui.q = e.target.value; ui._focusQ = true; render(); }
  if (e.target.id === "accq") { ui.accQ = e.target.value; ui._focusAq = true; render(); } });
document.addEventListener("change", async e => {
  if (e.target.classList && e.target.classList.contains("an-uncat") && e.target.value) {
    const key = e.target.dataset.key, [c, sb = ""] = e.target.value.split("|");
    const list = S.txns.filter(t => t.type === "gider" && t.category === "Diğer gider" && (IMP.learnKey(t.note || "") || "(açıklamasız)") === key);
    const ops = list.map(t => { const { id, ...d } = { ...t, category: c, sub: sb }; return { type: "set", col: "txns", id, data: d }; });
    if (live()) { if (!(await safe(() => batchWrite(ops)))) return; Drive.dirty(); }
    else { list.forEach(t => { t.category = c; t.sub = sb; }); saveDemo(); render(); }
    toast(`${list.length} kayıt "${c}${sb ? " › " + sb : ""}" yapıldı`); return;
  }
  if (e.target.closest && e.target.closest("#smsPanel")) {
    const t = e.target, i = +t.dataset.i, x = SMSP && SMSP.items[i];
    if (t.id === "sms-auto") { ls.set("kd-sms-mail", t.checked ? "1" : "0"); if (t.checked) { ls.set("kd-gmail-auto", "1"); Gmail.load(); if (!Gmail.valid()) { if (await Gmail.authorize()) { GAuto.need = false; } } setTimeout(() => gmailAutoImport(true), 500); } renderChips(); toast(t.checked ? "SMS e-postaları otomatik eklenecek" : "Otomatik SMS aktarımı kapalı"); return; }
    if (!x) return;
    if (t.classList.contains("sms-sel")) { x.sel = t.checked && !!x.accId; if (t.checked && !x.accId) toast("Önce hesap seç."); }
    else if (t.classList.contains("sms-acc")) { x.accId = t.value; if (x.p && t.value) ls.set("kd-sms-acc:" + (x.p.last4 || "x"), t.value); SMSP.items.forEach(y => { if (y !== x && !y.bad && y.p.last4 && y.p.last4 === x.p.last4 && !y.accId) y.accId = t.value; }); x.sel = !!t.value && x.dup !== "var"; }
    else if (t.classList.contains("sms-cat")) x.cat = t.value;
    return smsPanel();
  }
  if (e.target.id === "an-scope") { if (e.target.value === "sel") return scopePicker(); setScope(e.target.value); return render(); }
  if (e.target.id === "ftype") { ui.ftype = e.target.value; render(); }
  else if (e.target.id === "facc") { ui.facc = e.target.value; render(); }
  else if (e.target.id === "b-all") { document.querySelectorAll(".b-sel").forEach(i => { i.checked = e.target.checked; }); }
  else if (e.target.id === "f-cat") {
    const nw = e.target.value === "__new", ni = $("#f-cat-new"); ni.hidden = !nw; if (nw) ni.focus();
    const sub = $("#f-sub"); if (sub) { sub.innerHTML = subOptions(e.target.dataset.ctype, nw ? "" : e.target.value, ""); $("#f-sub-new").hidden = true; }
  }
  else if (e.target.id === "f-sub") { const nw = e.target.value === "__new", ni = $("#f-sub-new"); ni.hidden = !nw; if (nw) ni.focus(); }
  else if (["f-acc", "f-to", "f-cur"].includes(e.target.id) && $("#frm")?.dataset.kind === "txn") { if (e.target.id === "f-acc" && $("#f-cur")) $("#f-cur").value = ""; updateTxnUnits(); }
  else if (e.target.id === "f-kind" && $("#f-limit-box")) {
    const k = e.target.value, g = $("#f-group"); $("#f-limit-box").hidden = !isCredit({ kind: k });
    $("#f-group-lbl").textContent = k === "nakit" ? "Grup" : "Banka / Grup"; g.placeholder = k === "nakit" ? "Nakit" : "Örn. Ziraat";
    if (k === "nakit" && !g.value) g.value = "Nakit"; else if (k !== "nakit" && g.value === "Nakit") g.value = "";
    if (k === "nakit" && !$("#f-name").value) $("#f-name").placeholder = "Örn. Cüzdan, Kasa, Evdeki dolar";
  }
  else if (e.target.id === "f-asset") { const code = e.target.value; $("#f-open-lbl").textContent = `Açılış bakiyesi (${amtUnit({ asset: code })})`; updateOpenConv(); }
  else if (e.target.id === "camFile") { const f = e.target.files && e.target.files[0]; if (f) readStatement(f); }
  else if (e.target.id === "stmtFile") { const fs = [...(e.target.files || [])]; if (fs.length) readStatement(fs.length > 1 ? fs.filter(f => IMP.isImage(f)).length === fs.length ? fs : fs[0] : fs[0]); }
  else if (e.target.id === "imp-acc" && imp) { imp.accountId = e.target.value; }
  else if (e.target.id === "b-freq") { $("#b-month-row").hidden = e.target.value !== "yıllık"; }
  else if (e.target.id === "gm-auto") { const on = e.target.checked; ls.set("kd-gmail-auto", on ? "1" : "0"); toast(on ? "Otomatik içe aktarma açık" : "Otomatik içe aktarma kapalı"); renderChips(); if (on) setTimeout(() => { closeSheet(); gmailAutoImport(true); }, 400); }
  else if (e.target.closest && e.target.closest("#impPanel")) {
    const t = e.target, i = t.dataset.i != null ? +t.dataset.i : -1;
    if (t.classList.contains("imp-sel")) { imp.items[i].sel = t.checked; renderImport(); }
    else if (t.classList.contains("imp-amt")) { // görselden yanlış okunan tutarı düzelt
      const x = imp.items[i], raw = t.value.trim().replace(/−/g, "-"), v = Math.abs(parseAmt(raw.replace(/^[+-]\s*/, "")));
      if (!(v > 0)) { toast("Geçerli bir tutar yaz (örn. 1.250,00)."); return renderImport(); }
      const sg = /^-/.test(raw) ? -1 : /^\+/.test(raw) ? 1 : (x.amount < 0 ? -1 : 1);
      imp.edits = imp.edits || {}; imp.edits[x.row] = sg * v; buildImpItems(); renderImport(); toast("Tutar düzeltildi");
    }
    else if (t.classList.contains("imp-cat")) { // aynı açıklamalı diğer satırlara da uygula
      const k = IMP.learnKey(imp.items[i].desc), prev = imp.items[i].cat; let n = 0;
      imp.items.forEach((x, j) => { if (j === i || (k && IMP.learnKey(x.desc) === k && x.cat === prev)) { x.cat = t.value; if (j !== i) n++; } });
      if (n) { renderImport(); toast(`Benzer ${n} satır da "${t.value}" yapıldı`); }
    }
    else if (t.id === "imp-all") { imp.items.forEach(x => { x.sel = t.checked && x.dup !== "var"; }); renderImport(); }
    else if (t.id === "imp-fix") { imp.fixOpening = t.checked; renderImport(); }
    else if (t.id === "imp-limit" || t.id === "imp-avail") { imp[t.id === "imp-limit" ? "limit" : "avail"] = parseAmt(t.value); }
    else if (t.id === "imp-spent") { imp.spent = parseAmt(t.value); }
    else if (t.id === "imp-unit") { imp.unitMode = t.value; buildImpItems(); renderImport(); }
    else if (t.id === "imp-trade") { imp.tradeAcc = t.value; renderImport(); }
    else if (t.id === "imp-cut") { imp.cut = parseInt(t.value, 10) || ""; }
    else if (/^imp-/.test(t.id)) impMapChanged();
  }
  else if (e.target.id === "importFile") {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    try { const data = JSON.parse(await f.text()); if (await importData(data, "Yedek dosyası")) closeSheet(); }
    catch (err) { toast("Dosya okunamadı. Kasa Defteri'nin .json yedeğini seç."); }
  }
});
document.addEventListener("keydown", e => { if (e.key === "Escape" && $("#ov")) closeSheet();
  if ((e.key === "Enter" || e.key === " ") && e.target.dataset && e.target.dataset.openAccount && e.target.tagName !== "BUTTON") { e.preventDefault(); e.target.click(); } });

let tt; function toast(m) { clearTimeout(tt); $("#toastRoot").innerHTML = `<div class="toast" role="status">${esc(m)}</div>`; tt = setTimeout(() => { $("#toastRoot").innerHTML = ""; }, 3400); }

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => { }));
}
fetchRates(); setInterval(() => { if (!document.hidden) fetchRates(); }, 15 * 60e3);
document.addEventListener("visibilitychange", () => { if (!document.hidden) { fetchRates(); setTimeout(() => gmailAutoImport(), 1500); setTimeout(() => { syncReminders(); notifyDue(); }, 2500); } });
setInterval(() => { if (!document.hidden) gmailAutoImport(); }, 5 * 60e3);
if (configured) renderLogin(); // Firebase yüklenirken giriş kartı (düğme pasif) görünür
boot();

/* ---------- Kasa Asistanı: yaz/söyle → onay kartı → kaydet ---------- */
var AS = { open: false, log: [], drafts: {}, busy: false, rec: null }; // var: render() modül sonundan önce çağrılabilir
try { AS.log = JSON.parse(ls.get("kd-asst-log") || "[]").slice(-40); } catch (e) { AS.log = []; }
const asLogSave = () => { try { ls.set("kd-asst-log", JSON.stringify(AS.log.slice(-40).map(m => m.draft ? { ...m, html: m.done || "<i>Onay kartı (süresi doldu)</i>", draft: null } : m))); } catch (e) {} };
const aiCfg = () => { try { const c = JSON.parse(ls.get("kd-ai") || "null"); return c && c.k ? c : null; } catch (e) { return null; } };
const AI_MODELS = { gemini: "gemini-2.5-flash", claude: "claude-haiku-4-5" };
const AS_EX = ["Marketten 200 TL alışveriş", "Dün kartla 450 TL benzin", "Bankomattan karta 5.000 aktardım", "Netflix 15 dolar", "Ayın 20'sinde 8.000 kira ödeyeceğim", "Bu ay markete ne kadar harcadım?", "Kart borcum ne kadar?", "Son kaydı sil"];

function asCtx() {
  return {
    today: TODAY, lastAcc: ls.get("kd-last-acc") || "", lastBank: (payAccs()[0] || {}).id || "",
    cats: catsObj(), learned: AST.learnFrom(S.txns),
    accounts: S.accounts.filter(a => !a.hide || true).map(a => ({ id: a.id, name: a.name, group: groupOf(a), kind: a.kind, credit: isCredit(a), fav: !!a.fav, payFrom: a.payFrom || "", asset: accAsset(a) })),
    contacts: S.contacts.map(c => ({ id: c.id, name: c.name })),
    guess: (d, sg) => { const g = IMP.guessCategory(d.toLocaleUpperCase("tr"), sg, {}); return g; },
  };
}
function asPush(who, html, draft) { const m = { who, html, id: uid8(), t: Date.now(), draft: draft || null }; AS.log.push(m); if (AS.log.length > 60) AS.log.splice(0, AS.log.length - 60); asLogSave(); asRender(); return m; }
function asOpen() {
  if (ui.priv) { toast("Veriler gizli. Göstermek için sağ üstteki göz simgesine dokun."); return; }
  AS.open = true; if (!AS.log.length) asHello(); asRender(); setTimeout(() => $("#asIn")?.focus(), 50);
}
function asClose() { AS.open = false; asStopRec(); asRender(); }
function asHello() {
  asPush("bot", `Merhaba! Harcama, gelir, transfer ya da vade yaz; ben kaydı hazırlayayım, sen onayla. Sorular da sorabilirsin.<div class="as-chips">${AS_EX.map(x => `<button type="button" class="chip" data-as-ex="${esc(x)}">${esc(x)}</button>`).join("")}</div>`);
}
function asRender() {
  if (!AS) return;
  let r = $("#asstRoot"); if (!r) { r = document.createElement("div"); r.id = "asstRoot"; document.body.appendChild(r); }
  const fab = $("#asstBtn"); if (fab) fab.hidden = AS.open || ui.priv || $("#appRoot").hidden;
  if (!AS.open) { r.innerHTML = ""; return; }
  const sr = !!(window.SpeechRecognition || window.webkitSpeechRecognition), ai = aiCfg();
  const keep = $("#asIn")?.value || "";
  r.innerHTML = `<div class="as-panel" role="dialog" aria-label="Kasa Asistanı">
    <div class="as-head"><b>💬 Kasa Asistanı</b><span class="as-mode">${ai ? "Yerleşik + " + (ai.p === "claude" ? "Claude" : "Gemini") : "Yerleşik"}</span><span style="flex:1"></span>
      <button type="button" class="btn ghost small" data-as="settings" title="Yapay zekâ ayarı" aria-label="Ayarlar">⚙</button>
      <button type="button" class="btn ghost small" data-as="clear" title="Sohbeti temizle" aria-label="Temizle">🧹</button>
      <button type="button" class="btn ghost small" data-as="close" aria-label="Kapat">✕</button></div>
    <div class="as-log" id="asLog">${AS.log.map(m => `<div class="as-msg ${m.who}">${m.draft && AS.drafts[m.draft] ? asCard(m.draft) : m.html}</div>`).join("")}${AS.busy ? `<div class="as-msg bot"><span class="as-dots"><i></i><i></i><i></i></span></div>` : ""}</div>
    <form class="as-in" id="asForm"><input id="asIn" autocomplete="off" enterkeyhint="send" placeholder="Örn. marketten 200 TL alışveriş" value="${esc(keep)}">
      ${sr ? `<button type="button" class="btn ${AS.rec ? "danger" : ""}" data-as="mic" aria-label="Sesle yaz" title="Sesle yaz">${AS.rec ? "■" : "🎤"}</button>` : ""}
      <button class="btn primary" aria-label="Gönder">➤</button></form></div>`;
  const lg = $("#asLog"); if (lg) lg.scrollTop = lg.scrollHeight;
}

// ---- onay kartı
function asCard(id) {
  const d = AS.drafts[id]; if (!d) return "";
  const A = (sel, name = "acc") => `<select data-f="${name}">${accOpts(sel)}</select>`;
  if (d.kind === "txn") {
    const fx = d.cur && d.cur !== accAsset(acc(d.accountId)) ;
    const curSel = `<select data-f="cur">${["TRY", ...FX_CURS.filter(c => c !== "TRY")].map(c => `<option ${c === (d.cur || "TRY") ? "selected" : ""}>${c}</option>`).join("")}</select>`;
    return `<div class="as-card" data-card="${id}"><div class="seg" role="group">${["gider", "gelir", "transfer"].map(x => `<button type="button" data-as-type="${x}" aria-pressed="${d.type === x}">${x[0].toLocaleUpperCase("tr") + x.slice(1)}</button>`).join("")}</div>
      <div class="as-grid"><label>Tutar<span class="as-row"><input data-f="amount" inputmode="decimal" value="${amtStr(d.amount)}">${d.type !== "transfer" ? curSel : ""}</span></label>
      <label>Tarih<input data-f="date" type="date" value="${esc(d.date)}"></label>
      <label>${d.type === "transfer" ? "Çıkış hesabı" : "Hesap"}${A(d.accountId)}</label>
      ${d.type === "transfer" ? `<label>Giriş hesabı${A(d.toAccountId, "to")}</label>` : `<label>Kategori<select data-f="cat">${catOptions(d.type, d.category).replace(/<option value="__new">.*?<\/option>/, "")}</select></label>
      <label>Alt kategori<select data-f="sub">${subOptions(d.type, d.category, d.sub).replace(/<option value="__new">.*?<\/option>/, "")}</select></label>
      <label>Cari<select data-f="con">${opt(S.contacts.map(c => [c.id, c.name]), d.contactId, "— yok —")}</select></label>`}
      <label class="wide">Not<input data-f="note" value="${esc(d.note || "")}"></label></div>
      ${fx ? `<p class="small-note">${esc(d.cur)} tutar, güncel kurla ${esc(accAsset(acc(d.accountId)))}'ye çevrilip kaydedilir (kur bilgisi saklanır).</p>` : ""}
      ${d.accGuessed ? `<p class="small-note">Hesap belirtmedin; son kullandığını seçtim.</p>` : ""}
      <div class="as-act"><button type="button" class="btn primary" data-as="ok" data-id="${id}">✓ Kaydet</button><button type="button" class="btn" data-as="form" data-id="${id}">✎ Formda aç</button><button type="button" class="btn ghost" data-as="cancel" data-id="${id}">✕ İptal</button></div></div>`;
  }
  if (d.kind === "plan") return `<div class="as-card" data-card="${id}"><div class="seg" role="group">${[["ödeme", "Ödeme (borç)"], ["tahsilat", "Tahsilat (alacak)"]].map(([v, l]) => `<button type="button" data-as-dir="${v}" aria-pressed="${d.dir === v}">${l}</button>`).join("")}</div>
      <div class="as-grid"><label>Tutar (₺)<input data-f="amount" inputmode="decimal" value="${amtStr(d.amount)}"></label><label>Vade tarihi<input data-f="due" type="date" value="${esc(d.due || "")}" ${d.due ? "" : 'style="outline:2px solid var(--warn)"'}></label>
      <label>Kategori<select data-f="cat">${catOptions(d.dir === "tahsilat" ? "gelir" : "gider", d.category).replace(/<option value="__new">.*?<\/option>/, "")}</select></label>
      <label>Cari<select data-f="con">${opt(S.contacts.map(c => [c.id, c.name]), d.contactId, "— yok —")}</select></label>
      <label class="wide">Not<input data-f="note" value="${esc(d.note || "")}"></label></div>
      <p class="small-note">Vadeler'e eklenir; ${3} gün önce hatırlatılır.</p>
      <div class="as-act"><button type="button" class="btn primary" data-as="ok" data-id="${id}">✓ Vadeye ekle</button><button type="button" class="btn ghost" data-as="cancel" data-id="${id}">✕ İptal</button></div></div>`;
  if (d.kind === "del") { const t = S.txns.find(x => x.id === d.txnId); return t ? `<div class="as-card" data-card="${id}"><p style="margin:0 0 8px">Bu kayıt silinsin mi?</p>${asTxnLine(t)}<div class="as-act"><button type="button" class="btn danger" data-as="ok" data-id="${id}">🗑 Sil</button><button type="button" class="btn ghost" data-as="cancel" data-id="${id}">Vazgeç</button></div></div>` : "<i>Kayıt bulunamadı.</i>"; }
  if (d.kind === "edit") { const t = S.txns.find(x => x.id === d.txnId); return t ? `<div class="as-card" data-card="${id}"><p style="margin:0 0 8px">Son kayıt güncellensin mi?</p>${asTxnLine(t)}<p style="margin:8px 0">→ <b>${esc(d.label)}</b></p><div class="as-act"><button type="button" class="btn primary" data-as="ok" data-id="${id}">✓ Uygula</button><button type="button" class="btn ghost" data-as="cancel" data-id="${id}">Vazgeç</button></div></div>` : "<i>Kayıt bulunamadı.</i>"; }
  return "";
}
const asTxnLine = t => `<div class="as-line"><span>${t.type === "gelir" ? "🟢" : t.type === "transfer" ? "🔁" : "🔴"} <b>${esc(t.type === "transfer" ? `${accName(acc(t.accountId) || { name: "?" })} → ${accName(acc(t.toAccountId) || { name: "?" })}` : catLabel(t))}</b><br><small>${esc(dshort(t.date))} · ${esc(t.type === "transfer" ? "" : accName(acc(t.accountId) || { name: "?" }))}${t.note ? " · " + esc(t.note) : ""}</small></span><b class="num ${t.type === "gider" ? "neg" : t.type === "gelir" ? "pos" : ""}">${esc(t.fx ? fmtAsset(t.fx.amt, t.fx.cur) + " · " : "")}${esc(fmtAsset(t.amount, accAsset(acc(t.accountId))))}</b></div>`;

function asReadCard(id) {
  const d = AS.drafts[id], c = document.querySelector(`[data-card="${id}"]`); if (!d || !c) return d;
  const g = n => c.querySelector(`[data-f="${n}"]`)?.value;
  if (g("amount") != null) d.amount = parseAmt(g("amount"));
  for (const [k, n] of [["date", "date"], ["due", "due"], ["accountId", "acc"], ["toAccountId", "to"], ["category", "cat"], ["sub", "sub"], ["contactId", "con"], ["note", "note"], ["cur", "cur"]]) { const v = g(n); if (v != null) d[k] = v; }
  return d;
}
const lastTxnId = () => { let ids = []; try { ids = JSON.parse(ls.get("kd-asst-last") || "[]"); } catch (e) {} for (let i = ids.length - 1; i >= 0; i--) if (S.txns.some(t => t.id === ids[i])) return ids[i]; return null; };
function asTrack(id) { let ids = []; try { ids = JSON.parse(ls.get("kd-asst-last") || "[]"); } catch (e) {} ids.push(id); ls.set("kd-asst-last", JSON.stringify(ids.slice(-30))); }

function asCommit(id) {
  const d = asReadCard(id); if (!d) return;
  const m = AS.log.find(x => x.draft === id);
  const done = html => { delete AS.drafts[id]; if (m) { m.draft = null; m.html = html; m.done = html; } asLogSave(); asRender(); };
  if (d.kind === "txn") {
    if (!(d.amount > 0)) return toast("Tutarı yaz.");
    if (!acc(d.accountId)) return toast("Hesap seç.");
    const o = { id: uid8(), type: d.type, amount: d.amount, date: d.date || TODAY, accountId: d.accountId, note: d.note || "", src: "asst" };
    const code = accAsset(acc(o.accountId));
    if (d.type === "transfer") {
      if (!acc(d.toAccountId) || d.toAccountId === d.accountId) return toast("Giriş hesabını seç (çıkıştan farklı).");
      o.toAccountId = d.toAccountId; o.category = "Transfer"; o.contactId = "";
      const c2 = accAsset(acc(o.toAccountId)); if (c2 !== code) { const r1 = rateOf(code), r2 = rateOf(c2); if (!(r1 && r2)) return toast("Kur bulunamadı; formda aç."); o.toAmount = Math.round(o.amount * r1 / r2 * 1000) / 1000; }
    } else {
      o.category = d.category || (d.type === "gelir" ? "Diğer gelir" : "Diğer gider"); o.sub = d.sub || ""; o.contactId = d.contactId || "";
      const cur = d.cur || code;
      if (cur !== code) { const r = (rateOf(cur) || 0) / (rateOf(code) || 1); if (!(r > 0)) return toast(`${cur} kuru yok; formda aç.`); const fa = o.amount; o.amount = Math.round(fa * r * 100) / 100; o.fx = { cur, amt: fa, rate: Math.round(o.amount / fa * 10000) / 10000 }; }
      else if (code !== "TRY") o.rate = rateOf(code) || null;
      if (d.inst > 1 && d.type === "gider" && isCredit(acc(o.accountId))) o.inst = d.inst;
    }
    ls.set("kd-last-acc", o.accountId); put("txns", o); asTrack(o.id);
    done(`<div class="as-ok">✓ Kaydedildi</div>${asTxnLine(o)}<div class="as-act"><button type="button" class="btn small ghost" data-as="undo" data-txn="${o.id}">↶ Geri al</button><button type="button" class="btn small ghost" data-edit-txn="${o.id}">✎ Düzenle</button></div>`);
    return;
  }
  if (d.kind === "plan") {
    if (!(d.amount > 0)) return toast("Tutarı yaz."); if (!d.due) return toast("Vade tarihini seç.");
    const o = { id: uid8(), dir: d.dir, amount: d.amount, due: d.due, contactId: d.contactId || "", category: d.category || "", sub: d.sub || "", repeat: "", remind: 3, note: d.note || "", status: "bekliyor" };
    put("plans", o); done(`<div class="as-ok">✓ Vadeye eklendi</div><div class="as-line"><span>${d.dir === "tahsilat" ? "📥" : "📤"} <b>${esc(o.note || o.category)}</b><br><small>${esc(dshort(o.due))} · ${d.dir}${o.contactId && con(o.contactId) ? " · " + esc(con(o.contactId).name) : ""}</small></span><b class="num">${money(o.amount)}</b></div>`);
    return;
  }
  const t = S.txns.find(x => x.id === d.txnId); if (!t) return done("<i>Kayıt bulunamadı.</i>");
  if (d.kind === "del") { remove("txns", t.id); done(`<div class="as-ok">🗑 Silindi</div>${asTxnLine(t)}`); return; }
  if (d.kind === "edit") { const n = { ...t, ...d.patch }; if (d.patch.amount && t.fx) { const r = t.fx.rate || (t.amount / t.fx.amt); n.fx = { ...t.fx, amt: d.patch.amount }; n.amount = Math.round(d.patch.amount * r * 100) / 100; } put("txns", n); done(`<div class="as-ok">✓ Güncellendi</div>${asTxnLine(n)}`); }
}

// ---- cevaplar (sorular)
function asAnswer(r) {
  const P = r.period, inP = t => t.date >= P.from && t.date <= P.to;
  const base = t => inP(t) && !isMove(t) && (!r.accountId || t.accountId === r.accountId) && (!r.contactId || t.contactId === r.contactId);
  const prevRange = () => { const a = pd(P.from), b = pd(P.to), n = Math.round((b - a) / 864e5) + 1; if (P.from.slice(8) === "01") { const pa = new Date(a.getFullYear(), a.getMonth() - 1, 1), pb = new Date(a.getFullYear(), a.getMonth() - 1, Math.min(b.getDate(), new Date(a.getFullYear(), a.getMonth(), 0).getDate())); return [iso(pa), iso(pb)]; } return [addDays(P.from, -n), addDays(P.from, -1)]; };
  const sc = (r.accountId ? ` · ${esc(accName(acc(r.accountId)))}` : "") + (r.contactId && con(r.contactId) ? ` · ${esc(con(r.contactId).name)}` : "");
  if (r.q === "spend" || r.q === "income") {
    const ty = r.q === "spend" ? "gider" : "gelir", f = t => t.type === ty && (!r.category || t.category === r.category);
    const rows = S.txns.filter(t => base(t) && f(t)), tot = sum(rows, txTRY);
    const [pa, pb] = prevRange(), prev = sum(S.txns.filter(t => t.type === ty && !isMove(t) && t.date >= pa && t.date <= pb && (!r.category || t.category === r.category) && (!r.accountId || t.accountId === r.accountId)), txTRY);
    const ch = prev > 0 ? Math.round((tot - prev) / prev * 100) : null;
    const top = rows.slice().sort((a, b) => txTRY(b) - txTRY(a)).slice(0, 3);
    return `<b>${esc(P.label[0].toLocaleUpperCase("tr") + P.label.slice(1))}</b>${r.category ? " · " + esc(r.category) : ""}${sc}: <b class="num ${ty === "gider" ? "neg" : "pos"}">${money(tot)}</b> <small>(${rows.length} işlem)</small>${ch != null ? `<br><small>Önceki dönem (${dshort(pa)}–${dshort(pb)}): ${money0(prev)} · <b style="color:var(--${(ch > 0) === (ty === "gider") ? "neg" : "pos"})">${ch > 0 ? "+" : ""}${ch}%</b></small>` : ""}${top.length ? `<div class="as-sub">${top.map(asTxnLine).join("")}</div>` : ""}`;
  }
  if (r.q === "top") {
    const m = {}; S.txns.filter(t => base(t) && t.type === "gider").forEach(t => { m[t.category] = (m[t.category] || 0) + txTRY(t); });
    const tot = sum(Object.values(m), x => x), L = Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 6);
    return L.length ? `<b>${esc(P.label)}</b> en çok harcananlar${sc} (toplam ${money0(tot)}):<ol class="as-ol">${L.map(([c, v]) => `<li><span>${esc(c)}</span><b class="num">${money0(v)}</b><small> %${Math.round(v / tot * 100)}</small></li>`).join("")}</ol>` : `${esc(P.label)} gider yok.`;
  }
  if (r.q === "net") {
    const rows = S.txns.filter(base), inc = sum(rows.filter(t => t.type === "gelir"), txTRY), exp = sum(rows.filter(t => t.type === "gider"), txTRY);
    return `<b>${esc(P.label)}</b>${sc}: gelir <b class="num pos">${money0(inc)}</b> · gider <b class="num neg">${money0(exp)}</b> · net <b class="num ${inc - exp < 0 ? "neg" : "pos"}">${signed(inc - exp)}</b><br><small>Toplam net pozisyon: ${money0(totalCash())}</small>`;
  }
  if (r.q === "balance") {
    if (r.accountId) { const a = acc(r.accountId); return `<b>${esc(accName(a))}</b> bakiyesi: <b class="num ${balanceOf(a) < 0 ? "neg" : ""}">${esc(fmtAsset(balanceOf(a), accAsset(a)))}</b>`; }
    return `Net pozisyon: <b class="num">${money0(totalCash())}</b><ol class="as-ol">${accountGroups().map(g => `<li><span>${esc(g.name)}</span><b class="num ${g.total < 0 ? "neg" : ""}">${money0(g.total)}</b></li>`).join("")}</ol><small>Hesap adı yazarsan tek hesabı gösteririm (örn. "bankomat bakiyesi").</small>`;
  }
  if (r.q === "debt") {
    const cards = S.accounts.filter(isCredit).filter(a => !r.accountId || a.id === r.accountId); if (!cards.length) return "Kredi kartı hesabın yok.";
    const tot = sum(cards, a => Math.max(0, -valueTRY(a)));
    return `Kart borçları: <b class="num neg">${money(tot)}</b><ol class="as-ol">${cards.map(a => { const D = cardDue(a); return `<li><span>💳 ${esc(accName(a))}${D && D.due ? `<br><small>son ödeme ${dshort(D.due)}${D.rest ? ` · ekstre kalan ${money0(D.rest)}` : ""}${D.minRest ? ` · asgari ${money0(D.minRest)}` : ""}</small>` : ""}</span><b class="num neg">${money(Math.max(0, -balanceOf(a)))}</b></li>`; }).join("")}</ol>`;
  }
  if (r.q === "upcoming") {
    const L = pending().slice().sort((a, b) => a.due < b.due ? -1 : 1).slice(0, 6);
    return L.length ? `Yaklaşan vadeler:<ol class="as-ol">${L.map(p => `<li><span>${p.dir === "tahsilat" ? "📥" : "📤"} ${esc(p.note || p.category || p.dir)}${p.contactId && con(p.contactId) ? " · " + esc(con(p.contactId).name) : ""}<br><small>${dshort(p.due)}${p.due < TODAY ? " · <b style='color:var(--neg)'>gecikti</b>" : ""}</small></span><b class="num ${p.dir === "tahsilat" ? "pos" : "neg"}">${money0(p.amount)}</b></li>`).join("")}</ol>` : "Bekleyen vade yok.";
  }
  return "Bunu henüz cevaplayamıyorum.";
}

// ---- mesaj işle
async function asSend(text) {
  text = String(text || "").trim(); if (!text || AS.busy) return;
  asPush("me", esc(text));
  let r = AST.parse(text, asCtx());
  const ai = aiCfg();
  if (ai && (r.intent === "unknown" || (r.intent === "add" && r.conf < 0.65))) {
    AS.busy = true; asRender();
    try { const x = await aiParse(text, ai); if (x) r = x; } catch (e) { asPush("bot", `<small>Yapay zekâya ulaşılamadı (${esc(String(e.message || e).slice(0, 120))}); yerleşik sonuç kullanılıyor.</small>`); }
    AS.busy = false;
  }
  asHandle(r, text);
}
function asHandle(r, text) {
  if (r.intent === "help") return asHello();
  if (r.intent === "chat" && r.reply) return asPush("bot", esc(r.reply));
  if (r.intent === "query") return asPush("bot", asAnswer(r));
  if (r.intent === "add" || r.intent === "plan") {
    if (!S.accounts.length && r.intent === "add") return asPush("bot", "Önce bir hesap eklemelisin (Hesaplar → + Hesap).");
    const id = uid8();
    AS.drafts[id] = r.intent === "plan" ? { kind: "plan", ...r } : { kind: "txn", ...r, toAccountId: r.toAccountId || (S.accounts.find(a => a.id !== r.accountId) || {}).id };
    return asPush("bot", "", id);
  }
  if (r.intent === "delete-last" || r.intent === "edit-last") {
    const tid = lastTxnId(); if (!tid) return asPush("bot", "Asistanla eklenmiş bir kayıt bulamadım. Silmek ya da düzeltmek istediğin kayda İşlemler'den dokunabilirsin.");
    const id = uid8();
    if (r.intent === "delete-last") AS.drafts[id] = { kind: "del", txnId: tid };
    else {
      const t = S.txns.find(x => x.id === tid); let patch = null, label = "";
      if (r.field === "amount" && r.value > 0) { patch = { amount: r.value }; label = `Tutar: ${t.fx ? fmtAsset(r.value, t.fx.cur) : money(r.value)}`; }
      if (r.field === "category" && r.value?.category && t.type !== "transfer") { patch = { category: r.value.category, sub: r.value.sub || "" }; label = `Kategori: ${r.value.category}${r.value.sub ? " › " + r.value.sub : ""}`; }
      if (r.field === "account" && acc(r.value)) { patch = { accountId: r.value }; label = `Hesap: ${accName(acc(r.value))}`; }
      if (r.field === "date" && r.value) { patch = { date: r.value }; label = `Tarih: ${dshort(r.value)}`; }
      if (!patch) return asPush("bot", "Neyi değiştireceğimi anlayamadım. Örnek: “250'ydi”, “kategorisi ulaşım olsun”, “hesabı bankomat olsun”, “tarihi dün olsun”.");
      AS.drafts[id] = { kind: "edit", txnId: tid, patch, label };
    }
    return asPush("bot", "", id);
  }
  asPush("bot", `Tam anlayamadım. ${aiCfg() ? "" : "Tutarı ve ne olduğunu yazarsan kaydı hazırlarım. "}Örnekler:<div class="as-chips">${AS_EX.slice(0, 5).map(x => `<button type="button" class="chip" data-as-ex="${esc(x)}">${esc(x)}</button>`).join("")}</div>${aiCfg() ? "" : `<small>Serbest cümleleri anlamam için ⚙'den yapay zekâ anahtarı ekleyebilirsin.</small>`}`);
}

// ---- yapay zekâ (isteğe bağlı): yalnızca mesaj + hesap/kategori/cari adları gönderilir, bakiyeler gönderilmez
async function aiParse(text, cfg) {
  const cx = asCtx();
  const prompt = `Sen bir kişisel muhasebe uygulamasının Türkçe asistanısın. Kullanıcının mesajını SADECE JSON olarak yapılandır.
Bugün: ${cx.today}
Hesaplar: ${JSON.stringify(cx.accounts.map(a => ({ id: a.id, ad: (a.group ? a.group + " " : "") + a.name, tur: a.kind })))}
Gider kategorileri: ${JSON.stringify(cx.cats.gider.map(c => c.s.length ? c.n + " [" + c.s.join(", ") + "]" : c.n))}
Gelir kategorileri: ${JSON.stringify(cx.cats.gelir.map(c => c.n))}
Cariler: ${JSON.stringify(cx.contacts)}
Son kullanılan hesap id: ${cx.lastAcc || "-"}
Şema (yalnızca biri):
{"intent":"add","type":"gider|gelir|transfer","amount":sayı,"cur":"TRY|USD|EUR|GBP","date":"YYYY-MM-DD","accountId":"id","toAccountId":"id (transfer)","category":"listeden","sub":"alt kategori ya da boş","contactId":"id ya da boş","note":"kısa açıklama"}
{"intent":"plan","dir":"ödeme|tahsilat","amount":sayı,"due":"YYYY-MM-DD","category":"","contactId":"","note":""}
{"intent":"query","q":"spend|income|top|net|balance|debt|upcoming","from":"YYYY-MM-DD","to":"YYYY-MM-DD","label":"bu ay gibi","category":"","accountId":"","contactId":""}
{"intent":"delete-last"} | {"intent":"edit-last","field":"amount|category|account|date","value":...}
{"intent":"chat","reply":"kısa Türkçe cevap (kayıt ya da veri gerektirmeyen sorular için)"}
Kredi kartı borcu ödemesi = banka hesabından karta transfer. Hesap söylenmezse son kullanılanı seç. Tarih söylenmezse bugün.
Mesaj: ${JSON.stringify(text)}`;
  let out;
  if (cfg.p === "claude") {
    const res = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": cfg.k, "anthropic-version": "2023-06-01", "content-type": "application/json", "anthropic-dangerous-direct-browser-access": "true" }, body: JSON.stringify({ model: cfg.m || AI_MODELS.claude, max_tokens: 500, messages: [{ role: "user", content: prompt }] }) });
    const j = await res.json(); if (!res.ok) throw new Error(j.error?.message || res.status); out = (j.content || []).map(c => c.text || "").join("");
  } else {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.m || AI_MODELS.gemini)}:generateContent?key=${encodeURIComponent(cfg.k)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0 } }) });
    const j = await res.json(); if (!res.ok) throw new Error(j.error?.message || res.status); out = j.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
  }
  const m = out.match(/\{[\s\S]*\}/); if (!m) return null;
  const r = JSON.parse(m[0]); return aiClean(r, cx);
}
function aiClean(r, cx) {
  const okA = id => cx.accounts.some(a => a.id === id), okC = id => cx.contacts.some(c => c.id === id);
  const catOk = (ty, c) => (cx.cats[ty === "gelir" || ty === "tahsilat" ? "gelir" : "gider"] || []).find(x => x.n === c);
  const isoOk = s => /^\d{4}-\d{2}-\d{2}$/.test(s || "");
  if (r.intent === "add") {
    const type = ["gider", "gelir", "transfer"].includes(r.type) ? r.type : "gider", amount = +r.amount; if (!(amount > 0)) return null;
    const c = catOk(type, r.category);
    return { intent: "add", type, amount, cur: ["TRY", "USD", "EUR", "GBP"].includes(r.cur) ? r.cur : "TRY", date: isoOk(r.date) && r.date <= cx.today ? r.date : cx.today, accountId: okA(r.accountId) ? r.accountId : cx.lastAcc || cx.accounts[0]?.id, accGuessed: !okA(r.accountId), toAccountId: okA(r.toAccountId) ? r.toAccountId : "", category: type === "transfer" ? "Transfer" : c ? c.n : type === "gelir" ? "Diğer gelir" : "Diğer gider", sub: c && c.s.includes(r.sub) ? r.sub : "", contactId: okC(r.contactId) ? r.contactId : "", note: String(r.note || "").slice(0, 80), conf: 0.9, ai: true };
  }
  if (r.intent === "plan") { const amount = +r.amount; if (!(amount > 0)) return null; const dir = r.dir === "tahsilat" ? "tahsilat" : "ödeme", c = catOk(dir, r.category); return { intent: "plan", dir, amount, due: isoOk(r.due) ? r.due : "", category: c ? c.n : "", sub: "", contactId: okC(r.contactId) ? r.contactId : "", note: String(r.note || "").slice(0, 80) }; }
  if (r.intent === "query") { const q = ["spend", "income", "top", "net", "balance", "debt", "upcoming"].includes(r.q) ? r.q : "spend"; const per = isoOk(r.from) && isoOk(r.to) ? { from: r.from, to: r.to, label: r.label || `${r.from} – ${r.to}` } : AST.findPeriod("", cx.today); return { intent: "query", q, period: per, category: catOk(q === "income" ? "gelir" : "gider", r.category) ? r.category : "", accountId: okA(r.accountId) ? r.accountId : "", contactId: okC(r.contactId) ? r.contactId : "" }; }
  if (r.intent === "delete-last") return { intent: "delete-last" };
  if (r.intent === "edit-last") { let v = r.value; if (r.field === "amount") v = +v; if (r.field === "category") v = typeof v === "string" ? { category: v, sub: "" } : v; return { intent: "edit-last", field: r.field, value: v }; }
  if (r.intent === "chat" && r.reply) return { intent: "chat", reply: String(r.reply).slice(0, 600) };
  return null;
}
function asSettings() {
  const c = aiCfg() || { p: "gemini", k: "", m: "" };
  asPush("bot", `<div class="as-card" data-card="ai"><b>🤖 Yapay zekâ desteği (isteğe bağlı)</b>
    <p class="small-note">Yerleşik asistan anlayamadığında mesajı yapay zekâya sorar. Gönderilen: yalnızca <b>mesajın</b>, <b>hesap/kategori/cari adları</b>. Bakiyeler ve işlem geçmişi <b>gönderilmez</b>. Anahtar yalnızca <b>bu cihazda</b> saklanır.</p>
    <div class="as-grid"><label>Sağlayıcı<select data-f="p"><option value="gemini" ${c.p !== "claude" ? "selected" : ""}>Google Gemini (ücretsiz kotası var)</option><option value="claude" ${c.p === "claude" ? "selected" : ""}>Anthropic Claude</option></select></label>
    <label>Model (boş = varsayılan)<input data-f="m" value="${esc(c.m || "")}" placeholder="${AI_MODELS.gemini} / ${AI_MODELS.claude}"></label>
    <label class="wide">API anahtarı<input data-f="k" type="password" autocomplete="off" value="${esc(c.k || "")}" placeholder="Anahtarı buraya yapıştır"></label></div>
    <p class="small-note">Gemini anahtarı: <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> → “Create API key”. Claude: <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a>.</p>
    <div class="as-act"><button type="button" class="btn primary" data-as="ai-save">Kaydet</button>${aiCfg() ? `<button type="button" class="btn" data-as="ai-test">Dene</button><button type="button" class="btn ghost" data-as="ai-del">Anahtarı sil</button>` : ""}</div></div>`);
}
function asStopRec() { if (AS.rec) { try { AS.rec.stop(); } catch (e) {} AS.rec = null; } }
function asMic() {
  if (AS.rec) { asStopRec(); asRender(); return; }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition; if (!SR) return toast("Bu tarayıcı sesle yazmayı desteklemiyor; klavyedeki mikrofonu kullan.");
  const r = new SR(); r.lang = "tr-TR"; r.interimResults = true; r.maxAlternatives = 1; let fin = "";
  r.onresult = e => { let s = ""; for (const x of e.results) { s += x[0].transcript; if (x.isFinal) fin = s; } const i = $("#asIn"); if (i) i.value = s; };
  r.onerror = e => { AS.rec = null; asRender(); if (e.error === "not-allowed") toast("Mikrofon izni kapalı. Tarayıcı ayarlarından izin ver."); else if (e.error !== "no-speech" && e.error !== "aborted") toast("Ses anlaşılamadı: " + e.error); };
  r.onend = () => { const was = AS.rec; AS.rec = null; const v = fin || $("#asIn")?.value; asRender(); if (was && v) { $("#asIn").value = ""; asSend(v); } };
  AS.rec = r; asRender(); try { r.start(); } catch (e) { AS.rec = null; asRender(); }
}
document.addEventListener("click", e => {
  if (e.target.closest("#asstBtn")) return asOpen();
  const root = e.target.closest("#asstRoot"); if (!root) return;
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.asEx) { asSend(b.dataset.asEx); return; }
  if (b.dataset.asType) { const id = b.closest("[data-card]").dataset.card, d = asReadCard(id); d.type = b.dataset.asType; if (d.type !== "transfer") { const g = AST.parse((d.note || "") + " 1", asCtx()); d.category = g.intent === "add" && g.type === d.type ? g.category : d.type === "gelir" ? "Diğer gelir" : "Diğer gider"; d.sub = g.sub || ""; } return asRender(); }
  if (b.dataset.asDir) { const id = b.closest("[data-card]").dataset.card, d = asReadCard(id); d.dir = b.dataset.asDir; d.category = ""; return asRender(); }
  const a = b.dataset.as; if (!a) return;
  if (a === "close") return asClose();
  if (a === "clear") { AS.log = []; AS.drafts = {}; asLogSave(); asHello(); return; }
  if (a === "mic") return asMic();
  if (a === "settings") return asSettings();
  if (a === "ok") return asCommit(b.dataset.id);
  if (a === "cancel") { const m = AS.log.find(x => x.draft === b.dataset.id); delete AS.drafts[b.dataset.id]; if (m) { m.draft = null; m.html = m.done = "<i>İptal edildi.</i>"; } asLogSave(); return asRender(); }
  if (a === "form") { const d = asReadCard(b.dataset.id); const m = AS.log.find(x => x.draft === b.dataset.id); delete AS.drafts[b.dataset.id]; if (m) { m.draft = null; m.html = m.done = "<i>Formda düzenlemeye açıldı.</i>"; } asLogSave(); asClose();
    return txnForm({ type: d.type, amount: d.cur && d.cur !== accAsset(acc(d.accountId)) ? "" : d.amount, date: d.date, accountId: d.accountId, toAccountId: d.toAccountId, category: d.category, sub: d.sub, contactId: d.contactId, note: d.note, ...(d.cur && d.cur !== accAsset(acc(d.accountId)) ? { fx: { cur: d.cur, amt: d.amount } } : {}) }); }
  if (a === "undo") { const t = S.txns.find(x => x.id === b.dataset.txn); if (t) { remove("txns", t.id); b.closest(".as-msg").innerHTML = "<i>↶ Geri alındı.</i>"; const m = AS.log.find(x => x.html.includes(t.id)); if (m) m.html = "<i>↶ Geri alındı.</i>"; asLogSave(); } return; }
  if (a === "ai-save" || a === "ai-test") {
    const c = b.closest("[data-card]"), g = n => c.querySelector(`[data-f="${n}"]`).value.trim();
    if (a === "ai-save") { const k = g("k"); if (!k) return toast("Anahtarı yapıştır."); ls.set("kd-ai", JSON.stringify({ p: g("p"), k, m: g("m") })); toast("Yapay zekâ desteği açık"); }
    AS.busy = true; asRender();
    aiParse("dün marketten 123 tl alışveriş", aiCfg()).then(x => { AS.busy = false; asPush("bot", x ? "✓ Yapay zekâ çalışıyor. Artık serbest cümleleri de anlarım." : "Yapay zekâ cevap verdi ama anlaşılamadı; model adını kontrol et."); })
      .catch(err => { AS.busy = false; asPush("bot", `⚠ Yapay zekâ hatası: ${esc(String(err.message || err).slice(0, 200))}`); });
    return;
  }
  if (a === "ai-del") { ls.set("kd-ai", ""); try { localStorage.removeItem("kd-ai"); } catch (e) {} toast("Anahtar silindi"); asRender(); }
});
document.addEventListener("submit", e => { if (e.target.id !== "asForm") return; e.preventDefault(); e.stopPropagation(); const i = $("#asIn"), v = i.value; i.value = ""; asSend(v); }, true);
document.addEventListener("change", e => { const c = e.target.closest?.("#asstRoot [data-card]"); if (!c || !AS.drafts[c.dataset.card]) return; if (e.target.dataset.f === "cat" || e.target.dataset.f === "acc") { const d = asReadCard(c.dataset.card); if (e.target.dataset.f === "cat") d.sub = ""; asRender(); } });
document.addEventListener("keydown", e => { if (e.key === "Escape" && AS.open && !$("#ov")) asClose(); });
asRender(); // ilk render modül sonundan önce olduysa düğmeyi şimdi göster

/* ---------- Claude bağlantısı (Supabase köprüsü) ----------
   Claude, Kasa Defteri'ne doğrudan yazamaz (Firestore yalnızca senin Google girişinle açılır).
   Bunun yerine Claude bir "gelen kutusu"na iş bırakır; açık olan uygulama işi alır, kendi içe aktarma
   mantığıyla (aynı importKey, aynı tekrar kontrolü) Firestore'a yazar ve sonucu bildirir.
   Uygulama ayrıca Claude'un okuyabilmesi için hesap bakiyeleri ve son işlemlerden bir özet bırakır.
   Anahtar Firestore'daki kullanıcı belgesinde (meta.claudeKey) durur: aynı Google hesabıyla giren her cihaz kullanır. */
const KB_URL = "https://dpiuyhwjvagezsuhgqxp.supabase.co/rest/v1/rpc/";
const KB_APIKEY = "sb_publishable_df7D0hq4YaF3B-Ph9-KgRg_mBAsqpIx"; // herkese açık anahtar; tablolar yalnızca anahtarlı RPC ile açılır
const Bridge = {
  busy: false, last: 0, snapHash: "", snapAt: 0, err: "",
  key() { return live() && meta && typeof meta.claudeKey === "string" && meta.claudeKey.length >= 32 ? meta.claudeKey : ""; },
  async rpc(fn, args) {
    const r = await fetch(KB_URL + fn, { method: "POST", headers: { apikey: KB_APIKEY, "Content-Type": "application/json" }, body: JSON.stringify(args) });
    if (!r.ok) { let m = ""; try { m = (await r.json()).message; } catch (_) { } throw new Error(m || "Claude bağlantısı hatası " + r.status); }
    return r.status === 204 ? null : r.json();
  },
  async toggle() {
    if (mode !== "live") { toast("Önce defterinde en az bir kayıt olmalı."); return; }
    const k = this.key();
    if (k) {
      try { await this.rpc("kasa_unlink", { p_key: k }); } catch (e) { }
      meta.claudeKey = null;
      await safe(() => fb.fs.setDoc(metaRef(), { claudeKey: null }, { merge: true }), "Claude bağlantısı kapatıldı");
    } else {
      const nk = Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, "0")).join("");
      try { await this.rpc("kasa_pull", { p_key: nk }); }
      catch (e) { toast(/yetkisiz/.test(e.message) ? "Başka bir anahtar bağlı. Claude'dan bağlantıyı sıfırlamasını iste." : e.message); return; }
      meta.claudeKey = nk;
      await safe(() => fb.fs.setDoc(metaRef(), { claudeKey: nk }, { merge: true }), "Claude bağlantısı açıldı");
      closeSheet(); this.tick(true); return;
    }
    accountPanel();
  },
  // Claude'un okuyacağı özet: hesaplar (güncel bakiye) + son 180 günün işlemleri + bekleyen vadeler + kategoriler
  snapshot() {
    const from = addDays(TODAY, -180);
    return {
      at: new Date().toISOString(), today: TODAY,
      accounts: S.accounts.map(a => clean({ id: a.id, name: accName(a), kind: a.kind, asset: accAsset(a), balance: Math.round(balanceOf(a) * 100) / 100, limit: a.limit, cutDay: a.cutDay, stmtDebt: a.stmtDebt, stmtDate: a.stmtDate, dueDate: a.dueDate, minPay: a.minPay, excl: a.excl || undefined })),
      txns: S.txns.filter(t => t.date >= from).sort((a, b) => a.date < b.date ? 1 : -1).map(t => clean({ id: t.id, d: t.date, ty: t.type, amt: t.amount, acc: t.accountId, to: t.toAccountId, c: t.category, s: t.sub || undefined, n: (t.note || "").slice(0, 80), inst: t.inst, imp: t.importKey ? 1 : undefined, src: t.src })),
      plans: S.plans.filter(p => p.status !== "tamam").map(p => clean({ id: p.id, dir: p.dir, amt: p.amount, due: p.due, c: p.category, n: (p.note || "").slice(0, 80), repeat: p.repeat })),
      cats: catsObj(),
      bills: billsArr().map(b => clean({ id: b.id, name: b.name, amount: +b.amount || 0, day: b.day, freq: b.freq, month: b.freq === "yıllık" ? b.month : undefined, c: b.cat, s: b.sub || undefined, acc: b.accountId || undefined, match: b.match, active: b.active === false ? false : undefined })),
      billMonth: (() => { const m = TODAY.slice(0, 7); try { return { m, rows: billRows(m).map(r => clean({ id: r.b.id, st: r.st, due: r.due, exp: r.exp, pay: r.pay ? { id: r.pay.t.id, amt: r.pay.t.amount, d: r.pay.t.date, auto: r.pay.auto || undefined } : undefined })) }; } catch (e) { return { m, err: String(e.message || e) }; } })()
    };
  },
  async runJob(j) {
    const P = j.payload || {};
    if (j.kind === "file") { // ekstre dosyası (ya da Claude'un aynı okuyucuyla çıkardığı tablo): Gmail otomatik içe aktarmayla aynı yol
      let rows, file;
      if (Array.isArray(P.rows)) { rows = P.rows.map(r => Array.isArray(r) ? r.map(c => c ?? "") : []); if (P.meta) rows.meta = P.meta; rows.ids = Array.isArray(P.ids) ? P.ids.map(String) : []; file = new File([""], P.name || "ekstre.pdf"); }
      else { const bin = Uint8Array.from(atob(P.b64 || ""), c => c.charCodeAt(0)); file = new File([bin], P.name || "ekstre.pdf"); rows = await IMP.fileToRows(file); }
      const ids = [...new Set([...(rows.ids || []), ...IMP.statementIds("", file.name)])], byId = accountForIds(ids);
      const accId = acc(P.accountId) ? P.accountId : byId ? byId.id : null;
      if (!accId) return { status: "hata", result: { err: "hesap bulunamadı", ids } };
      imp = { accountId: accId }; setupImp(rows, file);
      const its = imp.items, sel = its.filter(x => x.sel);
      const res = { accountId: accId, account: accName(acc(accId)), found: its.length, added: sel.length, replaced: sel.filter(x => x.replaceId).length,
        skipped: its.filter(x => !x.sel).map(x => ({ d: x.date, amt: x.amount, n: (x.desc || "").slice(0, 50), why: x.dup || "seçilmedi" })),
        spent: Math.round(sum(sel.filter(x => x.type === "gider"), x => x.amt) * 100) / 100, income: Math.round(sum(sel.filter(x => x.type === "gelir"), x => x.amt) * 100) / 100,
        byCat: sel.filter(x => x.type === "gider").reduce((o, x) => { const c = x.cat.split("|")[0]; o[c] = Math.round(((o[c] || 0) + x.amt) * 100) / 100; return o; }, {}) };
      if (sel.length || imp.meta) await commitImport(true); else imp = null;
      return { status: sel.length ? "tamam" : "atlandi", result: res };
    }
    if (j.kind === "txn") { // tek kayıt (ör. SMS'ten harcama)
      const key = String(P.key || "claude-" + j.id);
      if (S.txns.some(t => t.claudeKey === key)) return { status: "atlandi", result: { why: "zaten var", key } };
      if (!acc(P.accountId) || !(+P.amount > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(P.date || "") || !["gelir", "gider", "transfer"].includes(P.type)) return { status: "hata", result: { err: "eksik alan (accountId, amount, date, type)" } };
      if (P.type === "transfer") { // hesaplar arası (ör. kart ödemesi): aynı para birimindeki iki hesap
        const to = acc(P.toAccountId); if (!to || to.id === P.accountId || accAsset(to) !== accAsset(acc(P.accountId))) return { status: "hata", result: { err: "geçersiz giriş hesabı" } };
        const t = { id: uid8(), type: "transfer", amount: Math.round(+P.amount * 100) / 100, date: P.date, accountId: P.accountId, toAccountId: to.id, category: "Transfer", sub: "", contactId: "", note: String(P.note || "").slice(0, 140), src: "claude", claudeKey: key };
        put("txns", t); return { status: "tamam", result: { id: t.id, key } };
      }
      const t = { id: uid8(), type: P.type, amount: Math.round(+P.amount * 100) / 100, date: P.date, accountId: P.accountId, category: P.category || (P.type === "gelir" ? "Diğer gelir" : "Diğer gider"), sub: P.sub || "", contactId: "", note: String(P.note || "").slice(0, 140), src: "claude", claudeKey: key };
      if (+P.inst > 1 && P.type === "gider") t.inst = +P.inst;
      if (P.billId && P.type === "gider" && billsArr().some(b => b.id === P.billId) && /^\d{4}-\d{2}$/.test(P.billMonth || "")) { t.billId = P.billId; t.billMonth = P.billMonth; } // fatura ödemesi
      put("txns", t);
      return { status: "tamam", result: { id: t.id, key } };
    }
    if (j.kind === "del") { // işlem silme: yalnızca tarih ve tutar da tutarsa (yanlış kaydı silmemek için)
      const t = S.txns.find(x => x.id === P.id);
      if (!t) return { status: "atlandi", result: { why: "işlem yok", id: P.id } };
      if ((P.date && t.date !== P.date) || (P.amount != null && Math.abs(t.amount - +P.amount) > 0.005)) return { status: "hata", result: { err: "tarih/tutar tutmuyor", id: t.id, date: t.date, amount: t.amount } };
      remove("txns", t.id);
      return { status: "tamam", result: { deleted: clean(t) } }; // geri almak için kaydın tamamı
    }
    if (j.kind === "sync") { // kartı bankayla eşitle: "Bankayla eşitle" formundaki kalan limitle aynı hesap
      const a = acc(P.accountId); if (!a || !isCredit(a)) return { status: "hata", result: { err: "kredi kartı hesabı yok" } };
      const lim = +P.limit > 0 ? +P.limit : +a.limit, av = +P.avail;
      if (!(lim > 0) || !isFinite(av) || av < 0 || av > lim) return { status: "hata", result: { err: "limit/kalan limit geçersiz" } };
      const prev = { syncBal: a.syncBal ?? null, syncDate: a.syncDate ?? null, balance: Math.round(balanceOf(a) * 100) / 100 };
      const o = { ...a, limit: lim, ...creditAnchor(a.id, lim, av) };
      if (P.spent != null && isFinite(+P.spent) && +P.spent >= 0) Object.assign(o, spentAnchor(a.id), { syncSpent: Math.round(+P.spent * 100) / 100 }); // dönem içi harcamalar (bankadaki)
      if (P.futInst != null && isFinite(+P.futInst) && +P.futInst >= 0) Object.assign(o, { futInst: Math.round(+P.futInst * 100) / 100, futInstDate: TODAY }); // gelecek dönem taksitleri toplamı
      put("accounts", o);
      return { status: "tamam", result: { accountId: a.id, prev, syncBal: o.syncBal, syncDate: o.syncDate } };
    }
    if (j.kind === "acc") { // hesap ayarı: yalnızca açılış bakiyesi/tarihi, limit, kesim günü
      const a = acc(P.accountId); if (!a) return { status: "hata", result: { err: "hesap yok" } };
      const ok = ["opening", "openingDate", "limit", "cutDay"], set = {}, prev = {};
      for (const [k, v] of Object.entries(P.set || {})) { if (!ok.includes(k)) continue; if (k === "openingDate" ? !/^\d{4}-\d{2}-\d{2}$/.test(v) : !isFinite(+v)) return { status: "hata", result: { err: "geçersiz değer: " + k } }; prev[k] = a[k] ?? null; set[k] = k === "openingDate" ? v : +v; }
      if (!Object.keys(set).length) return { status: "hata", result: { err: "değişecek alan yok" } };
      put("accounts", { ...a, ...set });
      return { status: "tamam", result: { accountId: a.id, prev, set } };
    }
    if (j.kind === "bill") { // sabit ödeme (fatura): tutar/gün/hesap değiştir, bir işlemi o ayın ödemesi olarak bağla ya da bağı kaldır
      const arr = billsArr(), i = arr.findIndex(b => b.id === P.billId); if (i < 0) return { status: "hata", result: { err: "fatura yok", billId: P.billId } };
      const b = arr[i], res = { billId: b.id, name: b.name };
      if (P.set) {
        const set = {}, prev = {};
        for (const [k, v] of Object.entries(P.set)) {
          let ok = false, val = v;
          if (k === "amount") { val = Math.round(+v * 100) / 100; ok = isFinite(val) && val >= 0; }
          else if (k === "day") { val = +v; ok = Number.isInteger(val) && val >= 1 && val <= 31; }
          else if (k === "accountId") ok = v === "" || !!acc(v);
          else if (k === "active") { val = !!v; ok = true; }
          else if (k === "match") { val = String(v).slice(0, 200); try { new RegExp(val, "i"); ok = true; } catch (e) { ok = false; } }
          if (!ok) return { status: "hata", result: { err: "geçersiz değer: " + k } };
          prev[k] = b[k] ?? null; set[k] = val;
        }
        if (!Object.keys(set).length) return { status: "hata", result: { err: "değişecek alan yok" } };
        arr[i] = { ...b, ...set }; res.prev = prev; res.set = set;
      }
      if (P.link) { // { month: "YYYY-MM", txnId }
        const m = P.link.month, t = S.txns.find(x => x.id === P.link.txnId);
        if (!/^\d{4}-\d{2}$/.test(m || "") || !t || t.type !== "gider") return { status: "hata", result: { err: "geçersiz bağlantı (ay ya da gider işlemi)" } };
        const other = S.txns.find(x => x.billId === b.id && x.billMonth === m && x.id !== t.id);
        if (other) return { status: "hata", result: { err: "bu ay için başka bir ödeme bağlı", txnId: other.id } };
        put("txns", { ...t, billId: b.id, billMonth: m }); res.linked = { txnId: t.id, month: m, prevBill: t.billId ? t.billId + "|" + t.billMonth : null };
      }
      if (P.unlink) { // { month: "YYYY-MM" }
        const t = S.txns.find(x => x.billId === b.id && x.billMonth === P.unlink.month);
        if (t) { const o = { ...t }; delete o.billId; delete o.billMonth; put("txns", o); res.unlinked = t.id; } else res.unlinked = null;
      }
      if (!P.set && !P.link && !P.unlink) return { status: "hata", result: { err: "set, link ya da unlink gerekli" } };
      if (P.set) saveBills(arr);
      return { status: "tamam", result: res };
    }
    return { status: "hata", result: { err: "bilinmeyen iş türü" } };
  },
  async tick(force) {
    const k = this.key(); if (!k || mode !== "live" || this.busy || !navigator.onLine) return;
    if (!force && Date.now() - this.last < 60e3) return;
    if (imp || ($("#sheetRoot") && $("#sheetRoot").innerHTML.trim())) return; // kullanıcı bir iş yaparken araya girme
    this.busy = true; this.last = Date.now(); this.err = "";
    let n = 0;
    try {
      const jobs = (await this.rpc("kasa_pull", { p_key: k })) || [];
      for (const j of jobs) {
        let out; try { out = await this.runJob(j); } catch (e) { imp = null; out = { status: "hata", result: { err: String(e.message || e).slice(0, 300) } }; }
        if (out.status === "tamam") n += out.result.added || 1;
        await this.rpc("kasa_ack", { p_key: k, p_id: j.id, p_status: out.status, p_result: out.result });
      }
      if (jobs.length) await new Promise(r => setTimeout(r, 1500)); // Firestore anlık görüntüsü güncellensin
      const snap = this.snapshot(), h = JSON.stringify({ ...snap, at: 0 });
      if (h !== this.snapHash || Date.now() - this.snapAt > 30 * 60e3) { await this.rpc("kasa_snapshot", { p_key: k, p_data: snap }); this.snapHash = h; this.snapAt = Date.now(); }
    } catch (e) { this.err = e.message || String(e); }
    this.busy = false;
    if (n) toast(`Claude ${n} kayıt ekledi`);
  }
};
setInterval(() => { if (!document.hidden) Bridge.tick(); }, 20e3);
document.addEventListener("visibilitychange", () => { if (!document.hidden) setTimeout(() => Bridge.tick(), 4000); });
