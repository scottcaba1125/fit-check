// Fit Check — standalone web app. Your closet lives in this phone's storage (IndexedDB);
// Claude is called directly with your own API key, which is stored only on this phone.
const SDK_URL = "https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.17.0/+esm";
const MODEL = "claude-opus-5-5";

const CATS = ["pants","buttonup","tshirt","shorts","tie","belt","shoes","quarterzip","outerwear","other"];
const CAT_LABEL = {pants:"Pants",buttonup:"Button-ups",tshirt:"T-shirts",shorts:"Shorts",tie:"Ties",belt:"Belts",shoes:"Shoes",quarterzip:"Quarter zips",outerwear:"Jackets / Outerwear",other:"Other"};
const TOPS = ["tshirt","buttonup","quarterzip","other"], BOTTOMS = ["pants","shorts"];
// pieces saved before the new tabs used these older names
const OLD_CATS = {top:"tshirt",bottom:"pants",dress:"other",accessory:"other"};
const normCat = c => CATS.includes(c) ? c : OLD_CATS[c] || "other";
const OCCASIONS = ["Everyday","School / work","Date night","Party","Gym","Formal event"];
const HEART_PATH = "M12 20.5s-7.5-4.6-9.3-9.4C1.6 8 3.4 4.5 7 4.5c2.1 0 3.7 1.2 5 3 1.3-1.8 2.9-3 5-3 3.6 0 5.4 3.5 4.3 6.6-1.8 4.8-9.3 9.4-9.3 9.4z";
const HEART = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${HEART_PATH}"/></svg>`;
const SPARK = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l1.9 6.1L20 10l-6.1 1.9L12 18l-1.9-6.1L4 10l6.1-1.9zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/></svg>`;
const SCAN_MSGS = ["Reading every piece…","Building colour stories…","Balancing proportions…","Matching the dress code…","Mixing textures…","Picking the shoes…","Final mirror check…"];
const ORDER = ["outerwear","quarterzip","buttonup","tshirt","other","tie","belt","pants","shorts","shoes"];
const HEX = /^#[0-9a-f]{6}$/i;
const $ = s => document.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const newId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

const S = {items: [], profile: {photo: "", style: ""}, saved: [], occ: "Everyday", cat: "all", looks: [], editId: null, trying: new Set(), orig: new Set(), renaming: null,
  try: {sel: {}, adj: {}, base: {}, cat: "tshirt", active: null, dims: {Sw: 600, Sh: 1000}, ai: null, showAi: true, aiBusy: false}, pick: null};
const cleaning = new Set();

const hr = new Date().getHours();
$("#hello").textContent = `What are we wearing ${hr < 12 ? "this morning" : hr < 17 ? "today" : "tonight"}?`;

/* ================= storage: IndexedDB on this phone ================= */
let dbp = null;
function idb() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open("fitcheck", 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore("items", {keyPath: "id"}); d.createObjectStore("saved", {keyPath: "id"}); d.createObjectStore("kv"); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await idb();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode), st = t.objectStore(store), out = fn(st);
    t.oncomplete = () => res(out?.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}
const dbAll = s => tx(s, "readonly", st => st.getAll());
const dbPut = (s, v) => tx(s, "readwrite", st => st.put(v));
const dbDel = (s, id) => tx(s, "readwrite", st => st.delete(id));
const kvGet = k => tx("kv", "readonly", st => st.get(k));
const kvSet = (k, v) => tx("kv", "readwrite", st => st.put(v, k));

/* ================= Claude ================= */
let SDK = null, client = null, clientKey = "";
const getKey = () => { try { return localStorage.getItem("fc_key") || ""; } catch (e) { return ""; } };
async function getClient() {
  const key = getKey();
  if (!key) throw {code: "nokey"};
  if (!SDK) SDK = (await import(SDK_URL)).default;
  if (!client || clientKey !== key) { client = new SDK({apiKey: key, dangerouslyAllowBrowser: true}); clientKey = key; }
  return client;
}
const img64 = dataUrl => ({type: "image", source: {type: "base64", media_type: "image/jpeg", data: dataUrl.split(",")[1]}});
async function ask({system, content, schema, effort, maxTokens}) {
  const c = await getClient();
  const stream = c.beta.messages.stream({
    model: MODEL, max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
    output_config: {effort, format: {type: "json_schema", schema}},
    system, messages: [{role: "user", content}],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw {code: "refusal"};
  if (msg.stop_reason === "max_tokens") throw {code: "truncated"};
  return JSON.parse(msg.content.filter(b => b.type === "text").map(b => b.text).join(""));
}
function aiError(e) {
  if (e?.code === "nokey") return "Add your Claude API key in the Me tab first.";
  if (e?.code === "refusal") return "Claude declined that request. Try different photos.";
  if (e?.code === "truncated") return "Claude's answer got cut off. Try again.";
  if (SDK && e instanceof SDK.AuthenticationError) return "That API key isn't working. Check it in the Me tab.";
  if (SDK && e instanceof SDK.RateLimitError) return "Too many requests. Wait a minute and try again.";
  if (SDK && e instanceof SDK.APIConnectionError) return "Couldn't reach Claude. Check your internet connection.";
  if (SDK && e instanceof SDK.APIError) return `Claude error: ${e.message}`;
  return "Something went wrong. Try again.";
}

/* ================= virtual try-on (Google Gemini image model) ================= */
// Claude can't draw images, so the try-on uses Gemini's image model with your own Google AI Studio key.
const GEM = "https://generativelanguage.googleapis.com/v1beta";
const IMG_MODELS = ["gemini-3.1-flash-image", "gemini-3-pro-image", "gemini-2.5-flash-image"];
const getGKey = () => { try { return localStorage.getItem("fc_gkey") || ""; } catch (e) { return ""; } };
const getGModel = () => { try { return localStorage.getItem("fc_gmodel") || IMG_MODELS[IMG_MODELS.length - 1]; } catch (e) { return IMG_MODELS[IMG_MODELS.length - 1]; } };
// Older AI Studio keys start "AIza"; newer ones start "AQ.". Send the key as an API key first and,
// if Google rejects that, as a bearer token; remember whichever way worked.
const AUTHS = ["apikey", "bearer"];
async function gemOnce(path, body, auth) {
  const k = getGKey();
  const r = await fetch(`${GEM}/${path}`, {method: body ? "POST" : "GET",
    headers: {...(auth === "bearer" ? {authorization: `Bearer ${k}`} : {"x-goog-api-key": k}), ...(body ? {"content-type": "application/json"} : {})},
    body: body ? JSON.stringify(body) : undefined});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw {code: "gem", status: r.status, message: j.error?.message || `HTTP ${r.status}`};
  return j;
}
async function gem(path, body) {
  let saved = ""; try { saved = localStorage.getItem("fc_gauth") || ""; } catch (e) {}
  const order = saved ? [saved, ...AUTHS.filter(a => a !== saved)] : AUTHS;
  let first;
  for (const a of order) {
    try { const j = await gemOnce(path, body, a); try { localStorage.setItem("fc_gauth", a); } catch (e) {} return j; }
    catch (e) {
      first = first || e;
      const authFail = e.status === 401 || e.status === 403 || (e.status === 400 && /api key|credential|token|authenticat/i.test(e.message));
      if (!authFail) throw e;
    }
  }
  throw first;
}
// pick the best image model this key can use
async function pickImageModel() {
  const j = await gem("models?pageSize=1000");
  const names = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes("generateContent"))
    .map(m => m.name.replace(/^models\//, ""));
  const rank = n => { const i = IMG_MODELS.findIndex(p => n.startsWith(p)); return i < 0 ? 99 : i * 2 + (/preview|exp/.test(n) ? 1 : 0); };
  const best = names.filter(n => /-image/.test(n) && rank(n) < 99).sort((a, b) => rank(a) - rank(b))[0];
  if (!best) throw {code: "gem", message: "This key has no Gemini image model available."};
  localStorage.setItem("fc_gmodel", best);
  return best;
}
const inline = dataUrl => ({inline_data: {mime_type: dataUrl.slice(5, dataUrl.indexOf(";")), data: dataUrl.split(",")[1]}});
const TRY_V = 2;   // 2 = made with the full-length / layering rules; older pictures get redone
async function tryOn(look) {
  if (!getGKey()) throw {code: "nogkey"};
  if (!S.profile.photo) throw {code: "nophoto"};
  const pieces = (look.itemIds || []).map(id => S.items.find(x => x.id === id)).filter(Boolean)
    .sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category));
  if (!pieces.length) throw {code: "gem", message: "These pieces were removed from your closet."};
  const parts = [{text: "IMAGE 1 — the person:"}, inline(S.profile.photo)];
  // The person doesn't wear cropped clothes: drop "cropped" from names and fit tags so the model never reads it.
  const unCrop = t => String(t || "").replace(/\b(cropped|crop)\b\s*/gi, "").replace(/\s{2,}/g, " ").replace(/^[\s,]+|[\s,]+$/g, "");
  const tops = pieces.filter(p => TOPS.includes(p.category) || p.category === "outerwear");
  const layered = tops.length > 1;
  pieces.forEach((p, n) => { const fit = unCrop(p.fit); parts.push({text: `IMAGE ${n + 2} — garment: ${unCrop(p.name) || p.name} (${CAT_LABEL[p.category] || p.category}${p.color ? ", " + p.color : ""}${fit ? ", " + fit + " fit" : ""})`}, inline(p.img)); });
  parts.push({text: `Virtual try-on. Create one photorealistic photo of the exact same person from IMAGE 1 wearing this complete outfit: ${pieces.map(p => unCrop(p.name) || p.name).join(", ")}.
- Keep the person identical: same face, hair, skin tone, body shape, height and proportions. Keep the same pose, camera angle, lighting and background where possible.
- Replace whatever they are currently wearing with ONLY the garments shown in images 2 onwards. Reproduce each garment faithfully: exact colour, pattern, fabric texture, logos, collar, buttons and length.
- Dress them the way a stylist would: layers in a natural order (jacket or quarter zip over the shirt, tie under the collar, belt at the waist). ${look.tip ? `Styling note: ${look.tip}` : ""}
- GARMENT LENGTH — very important: none of these clothes are cropped. Every top (t-shirt, shirt, quarter zip, sweater, jacket) is regular full length: its hem sits at the hips, covering the waistband of the pants or shorts. The garment photos are cut-outs and can make a piece look shorter than it is, so set each length from the person's own torso, not from the photo's proportions.${layered ? `
- LAYERING: the outer layer (${tops.filter(p => ["outerwear", "quarterzip"].includes(p.category)).map(p => unCrop(p.name) || p.name).join(", ") || "the top layer"}) is worn over the shirt underneath and is the SAME length as that shirt or slightly LONGER. Its hem must never end above the shirt's hem — the shirt must not show below the outer layer, and no midriff or waistband gap may show between the layers.` : ""}
- Show the full outfit head to toe, including the shoes, if the frame allows. Realistic drape, folds and fit for their body — no mannequin look, no text, no collage.`});
  const model = getGModel();
  const body = {contents: [{role: "user", parts}], generationConfig: {responseModalities: ["IMAGE"], imageConfig: {aspectRatio: "3:4"}}};
  let r;
  try { r = await gem(`models/${model}:generateContent`, body); }
  catch (e) {
    if (e.status !== 404) throw e;
    r = await gem(`models/${await pickImageModel()}:generateContent`, body); // saved model was retired; pick a new one
  }
  const out = (r.candidates?.[0]?.content?.parts || []).find(p => p.inlineData || p.inline_data);
  if (!out) throw {code: "noimg", reason: r.promptFeedback?.blockReason || r.candidates?.[0]?.finishReason};
  const d = out.inlineData || out.inline_data;
  const blob = await (await fetch(`data:${d.mimeType || d.mime_type};base64,${d.data}`)).blob();
  return shrink(blob, 1100, 0.85);
}
function tryError(e) {
  if (e?.code === "nogkey") return "Add your Gemini key in the Me tab to use try-on.";
  if (e?.code === "nophoto") return "Add a photo of yourself in the Me tab first.";
  if (e?.code === "noimg") return `The image model didn't return a picture${e.reason ? ` (${String(e.reason).toLowerCase().replace(/_/g, " ")})` : ""}. Try again, or try a different photo of yourself.`;
  if (e?.status === 401 || e?.status === 403 || (e?.status === 400 && /api key|credential|token|authenticat/i.test(e.message))) return `Google didn't accept that key (${e.message}). Check it in the Me tab.`;
  if (e?.status === 429) return "Google says you've hit your limit. Wait a minute, or check billing on your AI Studio key.";
  if (e?.code === "gem") return `Try-on error: ${e.message}`;
  if (e instanceof TypeError) return "Couldn't reach Google. Check your internet connection.";
  return "Try-on failed. Try again.";
}

const BOX = {type: "array", items: {type: "integer"}, description: "[x0,y0,x1,y1]: a tight box around the garment only (around both shoes if it's a pair), each value 0-1000 as a fraction of the image's width (x) or height (y)"};
const PT = {type: "array", items: {type: "integer"}, description: "[x,y], each 0-1000 as a fraction of image width / height"};
const LOCATE_SCHEMA = {type: "object", additionalProperties: false, required: ["box"], properties: {box: BOX}};
const BODY_SCHEMA = {type: "object", additionalProperties: false,
  required: ["fullBody","neck","shoulderL","shoulderR","waist","hipL","hipR","ankle","feet"],
  properties: {fullBody: {type: "boolean", description: "true if head to feet are all in frame"},
    neck: {...PT, description: "base of the neck, [x,y] 0-1000"}, shoulderL: {...PT, description: "outer shoulder point on the image's left, [x,y] 0-1000"},
    shoulderR: {...PT, description: "outer shoulder point on the image's right, [x,y] 0-1000"}, waist: {...PT, description: "centre of the natural waist / belt line, [x,y] 0-1000"},
    hipL: {...PT, description: "outer hip point on the image's left"}, hipR: {...PT, description: "outer hip point on the image's right"},
    ankle: {...PT, description: "midpoint between the ankles (bottom edge of the photo if cut off)"}, feet: {type: "integer", description: "y of the soles, 0-1000"}}};
const RATE_SCHEMA = {type: "object", additionalProperties: false, required: ["title","score","palette","why","tip"],
  properties: {title: {type: "string", description: "2-4 word evocative name"}, score: {type: "integer", description: "1-10, honest"},
    palette: {type: "array", items: {type: "string"}, description: "the outfit's 3 main colours as #rrggbb"},
    why: {type: "string", description: "1-2 sentences on what works and what doesn't: colour, proportion, formality"},
    tip: {type: "string", description: "one concrete move: a swap from the pieces they own, a tuck, roll or layer"}}};
const TAG_SCHEMA = {type: "object", additionalProperties: false,
  required: ["name","category","color","pattern","material","fit","formality","style","warmth","box"],
  properties: {
    name: {type: "string", description: "short specific name, e.g. Cropped olive bomber jacket"},
    category: {type: "string", enum: CATS, description: "pants = jeans, trousers, chinos, joggers; buttonup = any shirt with buttons down the front (dress shirts, oxfords, flannels, overshirts); tshirt = t-shirts, polos, tank tops; shorts; tie; belt; shoes = any footwear; quarterzip = quarter-zip pullovers; outerwear = jackets, coats, blazers, vests; other = anything else (hoodies, sweaters, hats, bags, jewellery)"},
    color: {type: "string", description: "exact main shade(s), e.g. washed charcoal"},
    pattern: {type: "string", description: "solid, or the pattern"},
    material: {type: "string", description: "likely fabric"},
    fit: {type: "string", description: "e.g. oversized, relaxed, slim, cropped, wide-leg"},
    formality: {type: "integer", description: "1 = gym/lounge, 3 = smart casual, 5 = black tie"},
    style: {type: "string", description: "2-4 words"},
    warmth: {type: "string", enum: ["light", "medium", "warm"]},
    box: BOX}};
const OUTFIT_SCHEMA = {type: "object", additionalProperties: false, required: ["outfits", "closetNote"],
  properties: {
    outfits: {type: "array", items: {type: "object", additionalProperties: false,
      required: ["title","itemIds","score","palette","why","tip"],
      properties: {
        title: {type: "string", description: "2-4 word evocative name"},
        itemIds: {type: "array", items: {type: "string"}},
        score: {type: "integer", description: "1-10, honest"},
        palette: {type: "array", items: {type: "string"}, description: "the outfit's 3 main colours as #rrggbb"},
        why: {type: "string", description: "1-2 sentences: colour story, proportions, fit for the occasion"},
        tip: {type: "string", description: "one specific styling move"}}}},
    closetNote: {type: "string", description: "the single piece that would most upgrade this closet for this occasion, and why"}}};

/* ================= photos ================= */
function shrink(file, max, q) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); res(c.toDataURL("image/jpeg", q));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("Couldn't read that photo")); };
    img.src = url;
  });
}

const loadImg = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("Couldn't read that photo")); i.src = src; });
const mk = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
const dimsOf = im => [im.naturalWidth || im.width, im.naturalHeight || im.height];

/* ================= background removal =================
   Claude finds the piece (a bounding box); this code then separates it from the background:
   colour models of "background" and "garment" are learned from outside/inside the box, the background
   is flood-filled in from the edges (stopping at strong edges), refined three times, then cleaned and feathered. */
function segment(im, box) {
  const [nw, nh] = dimsOf(im), k = Math.min(1, 300 / Math.max(nw, nh));
  const W = Math.max(8, Math.round(nw * k)), H = Math.max(8, Math.round(nh * k)), N = W * H;
  const cx = mk(W, H).getContext("2d", {willReadFrequently: true});
  cx.drawImage(im, 0, 0, W, H);
  const d = cx.getImageData(0, 0, W, H).data;
  const ok = Array.isArray(box) && box.length === 4 && box.every(v => isFinite(+v)) && +box[2] > +box[0] && +box[3] > +box[1];
  const [a0, a1, a2, a3] = ok ? box.map(v => Math.max(0, Math.min(1, +v / 1000))) : [.02, .02, .98, .98];
  const m = .04, X0 = (a0 - m) * W, Y0 = (a1 - m) * H, X1 = (a2 + m) * W, Y1 = (a3 + m) * H;
  const iw = (a2 - a0) * .3, ih = (a3 - a1) * .3;
  const I0 = (a0 + iw) * W, J0 = (a1 + ih) * H, I1 = (a2 - iw) * W, J1 = (a3 - ih) * H;
  const q = new Uint16Array(N), outside = new Uint8Array(N);
  let fgSet = new Uint8Array(N), bgSet;
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
    q[i] = (d[i * 4] >> 4) << 8 | (d[i * 4 + 1] >> 4) << 4 | (d[i * 4 + 2] >> 4);
    outside[i] = (x < 2 || y < 2 || x >= W - 2 || y >= H - 2 || x < X0 || x > X1 || y < Y0 || y > Y1) ? 1 : 0;
    fgSet[i] = (x >= I0 && x <= I1 && y >= J0 && y <= J1) ? 1 : 0;
  }
  bgSet = outside;
  const hist = set => {
    const h = new Float32Array(4096); let n = 0;
    for (let i = 0; i < N; i++) if (set[i]) { h[q[i]]++; n++; }
    const s = new Float32Array(4096);
    for (let r = 0; r < 16; r++) for (let g = 0; g < 16; g++) for (let b = 0; b < 16; b++) {
      const j = r << 8 | g << 4 | b; let v = h[j] * 2, c = 2;
      if (r > 0) { v += h[j - 256]; c++; } if (r < 15) { v += h[j + 256]; c++; }
      if (g > 0) { v += h[j - 16]; c++; } if (g < 15) { v += h[j + 16]; c++; }
      if (b > 0) { v += h[j - 1]; c++; } if (b < 15) { v += h[j + 1]; c++; }
      s[j] = v / c / Math.max(1, n) + 1e-5;
    }
    return [s, n];
  };
  let bg = new Uint8Array(N);
  const Q = new Int32Array(N), score = new Float32Array(N);
  for (let pass = 0; pass < 3; pass++) {
    const [hb, nb] = hist(bgSet), [hf, nf] = hist(fgSet);
    if (nf < 40 || nb < 40) break;
    for (let i = 0; i < N; i++) score[i] = Math.log(hb[q[i]] / hf[q[i]]);
    bg = new Uint8Array(N); let qh = 0, qt = 0;
    for (let i = 0; i < N; i++) if (outside[i]) { bg[i] = 1; Q[qt++] = i; }
    while (qh < qt) {
      const i = Q[qh++], x = i % W;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
        if (j < 0 || j >= N || bg[j]) continue;
        const diff = Math.abs(d[i * 4] - d[j * 4]) + Math.abs(d[i * 4 + 1] - d[j * 4 + 1]) + Math.abs(d[i * 4 + 2] - d[j * 4 + 2]);
        if (score[j] > .4 || (score[j] > -1.2 && diff < 16)) { bg[j] = 1; Q[qt++] = j; }
      }
    }
    bgSet = bg; fgSet = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (!bg[i]) fgSet[i] = 1;
  }
  let fg = new Uint8Array(N);
  for (let i = 0; i < N; i++) fg[i] = bg[i] ? 0 : 1;
  for (let p = 0; p < 2; p++) {               // majority smoothing
    const o = new Uint8Array(N);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      const s = fg[i - W - 1] + fg[i - W] + fg[i - W + 1] + fg[i - 1] + fg[i] + fg[i + 1] + fg[i + W - 1] + fg[i + W] + fg[i + W + 1];
      o[i] = s >= 5 ? 1 : 0;
    }
    fg = o;
  }
  const lab = new Int32Array(N).fill(-1), areas = [];   // keep the main piece(s): a pair of shoes stays two parts
  for (let s = 0; s < N; s++) {
    if (!fg[s] || lab[s] >= 0) continue;
    const id = areas.length; let qh = 0, qt = 0; Q[qt++] = s; lab[s] = id;
    while (qh < qt) {
      const i = Q[qh++], x = i % W;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W])
        if (j >= 0 && j < N && fg[j] && lab[j] < 0) { lab[j] = id; Q[qt++] = j; }
    }
    areas.push(qt);
  }
  const big = Math.max(0, ...areas), keep = areas.map(a => a >= Math.max(big * .12, N * .002));
  for (let i = 0; i < N; i++) fg[i] = fg[i] && keep[lab[i]] ? 1 : 0;
  const reach = new Uint8Array(N); let qh = 0, qt = 0;   // fill holes enclosed by the piece
  for (let i = 0; i < N; i++) { const x = i % W, y = (i / W) | 0; if ((x === 0 || y === 0 || x === W - 1 || y === H - 1) && !fg[i]) { reach[i] = 1; Q[qt++] = i; } }
  while (qh < qt) {
    const i = Q[qh++], x = i % W;
    for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W])
      if (j >= 0 && j < N && !fg[j] && !reach[j]) { reach[j] = 1; Q[qt++] = j; }
  }
  let area = 0;
  for (let i = 0; i < N; i++) { if (!reach[i]) fg[i] = 1; area += fg[i]; }
  let rough = false;
  if (area < N * .03 || area > N * .97) {            // couldn't separate it: fall back to the box
    rough = true;
    for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) fg[i] = x >= a0 * W && x <= a2 * W && y >= a1 * H && y <= a3 * H ? 1 : 0;
  }
  const out = mk(W, H), ox = out.getContext("2d"), od = ox.createImageData(W, H);
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {   // feather the edge
    let s = 0, c = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = y + dy, xx = x + dx; if (yy < 0 || xx < 0 || yy >= H || xx >= W) continue; s += fg[yy * W + xx]; c++;
    }
    od.data[i * 4 + 3] = Math.round(Math.max(0, Math.min(1, (s / c - .25) / .75)) * 255);
  }
  ox.putImageData(od, 0, 0);
  return {mask: out, rough};
}
function cutCanvas(im, maskSrc) {
  const [w, h] = dimsOf(im), c = mk(w, h), x = c.getContext("2d", {willReadFrequently: true});
  x.imageSmoothingQuality = "high";
  x.drawImage(maskSrc, 0, 0, w, h); x.globalCompositeOperation = "source-in"; x.drawImage(im, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data; let x0 = w, y0 = h, x1 = -1, y1 = -1, lum = 0, sat = 0, n = 0;
  for (let y = 0; y < h; y++) for (let X = 0; X < w; X++) {
    const i = (y * w + X) * 4, a = d[i + 3];
    if (a > 40) { if (X < x0) x0 = X; if (X > x1) x1 = X; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (a > 200) { lum += .299 * d[i] + .587 * d[i + 1] + .114 * d[i + 2]; sat += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]); n++; }
  }
  if (x1 < 0) return null;
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1, out = mk(cw, ch);
  out.getContext("2d").drawImage(c, x0, y0, cw, ch, 0, 0, cw, ch);
  return {c: out, lum: n ? lum / n : 128, sat: n ? sat / n : 0};
}
// Grey product card; grey pieces go on a near-black card instead so they don't disappear into it.
const CARD_V = 1, CARD_GREY = "#8e8e93", CARD_BLACK = "#0e0e10";
const GREY_WORDS = /gr[ae]y|charcoal|silver|slate|heather|ash|graphite|pewter|smoke|stone/i;
function cardColour(cut, colour) {
  if (cut.lum < 55) return CARD_GREY;                                 // near-black pieces need the lighter card
  const greyByEye = cut.sat < 22 && cut.lum >= 55 && cut.lum <= 205;  // little colour, middle brightness
  return greyByEye || GREY_WORDS.test(colour || "") ? CARD_BLACK : CARD_GREY;
}
function composeCard(im, maskSrc, colour) {
  const cut = cutCanvas(im, maskSrc); if (!cut) return null;
  const W = 480, H = 640, o = mk(W, H), x = o.getContext("2d");
  x.fillStyle = cardColour(cut, colour); x.fillRect(0, 0, W, H);
  const k = Math.min(W * .8 / cut.c.width, H * .8 / cut.c.height, 3), dw = cut.c.width * k, dh = cut.c.height * k;
  x.shadowColor = "rgba(0,0,0,.16)"; x.shadowBlur = 24; x.shadowOffsetY = 10; x.imageSmoothingQuality = "high";
  x.drawImage(cut.c, (W - dw) / 2, (H - dh) / 2, dw, dh);
  return o.toDataURL("image/jpeg", .86);
}
/* AI background removal: a segmentation model that runs on the phone itself (no photo leaves it).
   The model (~40 MB) downloads once and is cached; if it can't load, the colour cutter above is used. */
const CUT_V = 3;
const BG_LIB = "https://esm.sh/@imgly/background-removal@1.7.0";
let bgLib = null;
const bgRemove = () => bgLib || (bgLib = import(BG_LIB).catch(e => { bgLib = null; throw e; }));
/* Hangers and hooks are thin; clothes are not. Shave off everything thinner than about 2.5% of the photo
   (an "opening"), keep the big piece(s), then give back the garment's own fine edge within that distance. */
function dropHanger(d, W, H) {
  const N = W * H, r = Math.max(3, Math.round(Math.max(W, H) * .012));
  const m = new Uint8Array(N); for (let i = 0; i < N; i++) m[i] = d[i * 4 + 3] > 128 ? 1 : 0;
  // square min/max filter of radius r, done as two 1-D passes with running counts
  const pass = (src, want, horiz, r) => {
    const out = new Uint8Array(N), [L, M] = horiz ? [W, H] : [H, W];
    for (let a = 0; a < M; a++) {
      const at = b => horiz ? a * W + b : b * W + a;
      let n = 0;
      for (let b = 0; b < Math.min(r, L); b++) n += src[at(b)] === want;
      for (let b = 0; b < L; b++) {
        if (b + r < L) n += src[at(b + r)] === want;
        if (b - r - 1 >= 0) n -= src[at(b - r - 1)] === want;
        out[at(b)] = n > 0 ? want : 1 - want;
      }
    }
    return out;
  };
  const erode = (a, k) => pass(pass(a, 0, true, k), 0, false, k), dilate = (a, k) => pass(pass(a, 1, true, k), 1, false, k);
  const body = dilate(erode(m, r), r);
  // keep only the main piece(s); a hook cut loose from the shoulders is dropped
  const lab = new Int32Array(N).fill(-1), Q = new Int32Array(N), areas = [];
  for (let s0 = 0; s0 < N; s0++) {
    if (!body[s0] || lab[s0] >= 0) continue;
    const id = areas.length; let qh = 0, qt = 0; Q[qt++] = s0; lab[s0] = id;
    while (qh < qt) { const i = Q[qh++], x = i % W;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W])
        if (j >= 0 && j < N && body[j] && lab[j] < 0) { lab[j] = id; Q[qt++] = j; } }
    areas.push(qt);
  }
  if (!areas.length) return;
  const big = Math.max(...areas);
  for (let i = 0; i < N; i++) body[i] = body[i] && areas[lab[i]] >= big * .15 ? 1 : 0;
  const near = dilate(body, Math.max(1, r >> 1));  // give back a little edge, not the hanger's tips
  let kept = 0; for (let i = 0; i < N; i++) kept += near[i] && m[i];
  if (kept < N * .02) return;                       // never wipe out a piece that is itself thin
  for (let i = 0; i < N; i++) if (!near[i]) d[i * 4 + 3] = 0;
  // the hook sits above the shoulders: clear rows above the first one that is at least 30% as wide as the piece
  // (a hood is wider than that, so it stays)
  const width = new Int32Array(H); let widest = 0;
  for (let y = 0; y < H; y++) { let a = W, b = -1; for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 128) { if (x < a) a = x; b = x; } width[y] = b < 0 ? 0 : b - a + 1; widest = Math.max(widest, width[y]); }
  let top = 0; while (top < H && width[top] < widest * .3) top++;
  for (let y = 0; y < top; y++) for (let x = 0; x < W; x++) d[(y * W + x) * 4 + 3] = 0;
}
async function aiMask(im, cat) {
  const {removeBackground} = await bgRemove();
  const [w, h] = dimsOf(im), c = mk(w, h); c.getContext("2d").drawImage(im, 0, 0, w, h);
  const blob = await new Promise(r => c.toBlob(r, "image/png"));
  const out = await loadImg(URL.createObjectURL(await removeBackground(blob, {model: "isnet_quint8", output: {format: "image/png"}})));
  const W = Math.round(w * Math.min(1, 640 / Math.max(w, h))), H = Math.round(h * W / w);
  const m = mk(W, H), x = m.getContext("2d", {willReadFrequently: true});
  x.drawImage(out, 0, 0, W, H); URL.revokeObjectURL(out.src);
  const id = x.getImageData(0, 0, W, H), d = id.data; let area = 0;
  for (let i = 0; i < d.length; i += 4) { d[i] = d[i + 1] = d[i + 2] = 0; if (d[i + 3] > 128) area++; }   // keep only the alpha
  if (area < W * H * .02) throw new Error("nothing found");
  if (!["belt", "shoes"].includes(cat)) dropHanger(d, W, H);
  x.putImageData(id, 0, 0);
  return m;
}
async function bestMask(im, box, cat) {
  try { return {mask: await aiMask(im, cat), rough: false}; }
  catch (e) { console.warn("AI cut-out unavailable, using colour cutter:", e); return segment(im, box); }
}
async function makeCut(src, box, cat, colour) {
  const im = await loadImg(src), {mask, rough} = await bestMask(im, box, cat);
  const img = composeCard(im, mask, colour);
  return img ? {img, mask: mask.toDataURL("image/png"), rough, cutV: CUT_V, cardV: CARD_V} : null;
}
async function locate(src) {
  try {
    const r = await ask({system: "You locate clothing in photos for a closet app. Ignore any person completely.",
      content: [img64(src), {type: "text", text: "Give a tight bounding box around the clothing item (both shoes if it's a pair)."}],
      schema: LOCATE_SCHEMA, effort: "low", maxTokens: 2000});
    return r?.box || null;
  } catch (e) { return null; }
}
const cutCache = new Map();
function cutFor(it) {
  const key = it.id + ":" + (it.mask || "").length + ":" + (it.src || it.img || "").length;
  if (!cutCache.has(key)) cutCache.set(key, (async () => {
    const im = await loadImg(it.src || it.img);
    const cut = it.mask ? cutCanvas(im, await loadImg(it.mask)) : {c: (() => { const [w, h] = dimsOf(im), c = mk(w, h); c.getContext("2d").drawImage(im, 0, 0); return c; })()};
    if (!cut) throw new Error("empty");
    return {url: cut.c.toDataURL("image/png"), ar: cut.c.height / cut.c.width};
  })());
  return cutCache.get(key);
}

/* ================= navigation ================= */
function show(v) {
  document.querySelectorAll(".view").forEach(s => s.classList.toggle("on", s.id === "v-" + v));
  document.querySelectorAll("nav button").forEach(b => b.dataset.v === v ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
  window.scrollTo(0, 0);
  if (v === "try") { renderTry(); ensureBody(); }
}
document.querySelectorAll("nav button").forEach(b => b.addEventListener("click", () => show(b.dataset.v)));

/* ================= closet ================= */
function renderCats() {
  const counts = {}; S.items.forEach(i => counts[i.category] = (counts[i.category] || 0) + 1);
  $("#cats").innerHTML = [["all", `All ${S.items.length}`], ...CATS.filter(c => c !== "other" || counts[c]).map(c => [c, `${CAT_LABEL[c]} ${counts[c] || 0}`])]
    .map(([k, l]) => `<button class="chip" data-c="${k}" aria-pressed="${S.cat === k}">${esc(l)}</button>`).join("");
}
const needsCut = () => S.items.filter(i => !i.tagging && !i.noCut && (!i.mask || (i.cutV || 1) < CUT_V) && !cleaning.has(i.id));
function renderCloset() {
  renderCats();
  const list = S.items.filter(i => S.cat === "all" || i.category === S.cat);
  $("#closet").innerHTML = list.length ? list.map(i => {
    const busy = i.tagging || cleaning.has(i.id);
    return `<button class="item${busy ? " busy" : ""}" data-id="${esc(i.id)}"><img src="${esc(i.img)}" alt="${esc(i.name)}"><span>${esc(i.tagging ? "Cutting out…" : cleaning.has(i.id) ? "Cleaning up…" : i.name)}</span></button>`;
  }).join("")
    : `<div class="empty" style="grid-column:1/-1">${S.cat === "all" ? "Your closet is empty." : `No ${esc(CAT_LABEL[S.cat].toLowerCase())} yet.`} Tap <b>+ Add clothes</b> — on iPhone you can shoot straight from the camera.</div>`;
  const n = S.items.length, todo = needsCut().length;
  $("#bigCount").textContent = n;
  $("#count").textContent = `${n} piece${n === 1 ? "" : "s"}`;
  $("#clean").hidden = !todo || cleaning.size > 0;
  $("#clean").textContent = `Clean up ${todo} photo${todo === 1 ? "" : "s"}`;
  renderRack();
}
const putItem = i => { const {tagging, ...body} = i; return dbPut("items", body); };
$("#cats").addEventListener("click", e => { const b = e.target.closest("[data-c]"); if (b) { S.cat = b.dataset.c; renderCloset(); } });

async function tagItem(img) {
  return ask({
    system: "You are an expert wardrobe stylist cataloguing clothing for a closet app. Describe only the garment. If a person, face or body appears in the photo, ignore them completely and never mention them. Name exact shades (e.g. washed charcoal, not grey).",
    content: [img64(img), {type: "text", text: "Catalogue this one clothing item."}],
    schema: TAG_SCHEMA, effort: "low", maxTokens: 4000,
  });
}
$("#add").addEventListener("change", async e => {
  const files = [...e.target.files]; e.target.value = "";
  if (!files.length) return;
  let warned = "", rough = 0;
  for (let n = 0; n < files.length; n++) {
    $("#cstatus").textContent = `Cutting out ${n + 1} of ${files.length}…`;
    try {
      const src = await shrink(files[n], 640, 0.74);
      const item = {id: newId("i"), img: src, src, name: "New piece", category: "other", color: "", added: Date.now(), tagging: true};
      S.items.unshift(item); renderCloset();
      try { const t = await tagItem(src); Object.assign(item, t, {category: normCat(t.category)}); }
      catch (err) { warned = aiError(err); }
      const cut = await makeCut(src, item.box, item.category, item.color).catch(() => null);
      if (cut) { if (cut.rough) rough++; Object.assign(item, {img: cut.img, mask: cut.mask, cutV: cut.cutV, cardV: cut.cardV}); }
      item.tagging = false;
      await putItem(item);
      renderCloset();
    } catch (err) { $("#cstatus").textContent = err.message || "Couldn't save that photo."; }
  }
  $("#cstatus").textContent = warned ? `Added ${files.length}, but not tagged: ${warned}`
    : `Added ${files.length}.` + (rough ? ` ${rough} had a busy background — tap to touch up the cut-out.` : " Tap any piece to fix its tags or touch up the cut-out.");
});
$("#clean").addEventListener("click", async () => {
  const todo = needsCut(); if (!todo.length) return;
  todo.forEach(i => cleaning.add(i.id)); renderCloset();
  let done = 0;
  for (const i of todo) {
    $("#cstatus").textContent = `Cleaning up ${++done} of ${todo.length}…`;
    try {
      const src = i.src || i.img, cut = await makeCut(src, i.box, i.category, i.color);
      if (cut) { Object.assign(i, {src, img: cut.img, mask: cut.mask, cutV: cut.cutV, cardV: cut.cardV}); await putItem(i); }
    } catch (e) {}
    cleaning.delete(i.id); renderCloset();
  }
  $("#cstatus").textContent = "Done — every piece is on a clean card. Tap one to touch it up.";
});

$("#sCat").innerHTML = CATS.map(c => `<option value="${c}">${CAT_LABEL[c]}</option>`).join("");
/* edit sheet with cut-out touch-up brush */
const ED = {im: null, mask: null, mode: "erase", dirty: false, keepOrig: false, drawing: false, last: null, tmp: null, raf: 0};
const can = $("#sCan");
function drawEdit() {
  ED.raf = 0; if (!ED.im) return;
  const [w, h] = dimsOf(ED.im);
  if (can.width !== w || can.height !== h) { can.width = w; can.height = h; ED.tmp = mk(w, h); }
  const x = can.getContext("2d"), t = ED.tmp.getContext("2d");
  x.globalAlpha = 1; x.fillStyle = "#fff"; x.fillRect(0, 0, w, h);
  x.globalAlpha = .22; x.drawImage(ED.im, 0, 0); x.globalAlpha = 1;
  t.globalCompositeOperation = "source-over"; t.clearRect(0, 0, w, h); t.drawImage(ED.mask, 0, 0, w, h);
  t.globalCompositeOperation = "source-in"; t.drawImage(ED.im, 0, 0);
  x.drawImage(ED.tmp, 0, 0);
}
const fullMask = im => { const [w, h] = dimsOf(im), k = Math.min(1, 300 / Math.max(w, h)), c = mk(Math.round(w * k), Math.round(h * k)), x = c.getContext("2d"); x.fillStyle = "#000"; x.fillRect(0, 0, c.width, c.height); return c; };
function setMode(m) { ED.mode = m; $("#bErase").setAttribute("aria-pressed", m === "erase"); $("#bRestore").setAttribute("aria-pressed", m === "restore"); }
$("#closet").addEventListener("click", async e => {
  const b = e.target.closest("[data-id]"); if (!b) return;
  const i = S.items.find(x => x.id === b.dataset.id); if (!i || i.tagging || cleaning.has(i.id)) return;
  S.editId = i.id; $("#sName").value = i.name || ""; $("#sCat").value = i.category; $("#sColor").value = i.color || "";
  $("#sDel").textContent = "Delete"; $("#sMsg").textContent = i.mask ? "Brush over leftover background to erase it, or over the piece to bring it back." : "Tap Auto cut again to remove the background.";
  Object.assign(ED, {dirty: false, keepOrig: false, im: null}); setMode("erase");
  $("#bOld").hidden = !(i.cutV >= 2 && !i.noCut);   // pieces the AI cutter redid can go back to the earlier cut
  $("#sheet").classList.add("on");
  try {
    const im = await loadImg(i.src || i.img), mask = i.mask ? await loadImg(i.mask) : null;
    if (S.editId !== i.id) return;
    ED.im = im;
    if (mask) { ED.mask = mk(mask.naturalWidth, mask.naturalHeight); ED.mask.getContext("2d").drawImage(mask, 0, 0); } else ED.mask = fullMask(im);
    drawEdit();
  } catch (err) { $("#sMsg").textContent = err.message; }
});
const pt = e => { const r = can.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * ED.mask.width, (e.clientY - r.top) / r.height * ED.mask.height]; };
function stroke(a, b) {
  const x = ED.mask.getContext("2d");
  x.globalCompositeOperation = ED.mode === "erase" ? "destination-out" : "source-over";
  x.strokeStyle = "#000"; x.lineCap = "round"; x.lineJoin = "round"; x.lineWidth = Math.max(ED.mask.width, ED.mask.height) * .06;
  x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0] + .01, b[1]); x.stroke();
  ED.dirty = true; ED.keepOrig = false;
  if (!ED.raf) ED.raf = requestAnimationFrame(drawEdit);
}
can.addEventListener("pointerdown", e => { if (!ED.im) return; e.preventDefault(); can.setPointerCapture(e.pointerId); ED.drawing = true; ED.last = pt(e); stroke(ED.last, ED.last); });
can.addEventListener("pointermove", e => { if (!ED.drawing) return; const p = pt(e); stroke(ED.last, p); ED.last = p; });
["pointerup", "pointercancel"].forEach(t => can.addEventListener(t, () => { ED.drawing = false; }));
$("#bErase").addEventListener("click", () => setMode("erase"));
$("#bRestore").addEventListener("click", () => setMode("restore"));
$("#bRecut").addEventListener("click", async () => {
  const i = S.items.find(x => x.id === S.editId); if (!i || !ED.im) return;
  const b = $("#bRecut"); b.disabled = true; $("#sMsg").textContent = "Cutting it out… (the first time downloads the cutter, about 40 MB)";
  const {mask, rough} = await bestMask(ED.im, i.box, i.category);
  ED.mask = mask; ED.dirty = true; ED.keepOrig = false; drawEdit(); b.disabled = false;
  $("#sMsg").textContent = rough ? "Busy background — brush away what's left, then Save." : "Cut out. Brush to touch up, then Save.";
});
// The earlier cutter gives the same result every time from the same photo, so this rebuilds the old cut-out exactly
// (touch-ups brushed by hand before the clean-up can't be brought back).
$("#bOld").addEventListener("click", () => {
  const i = S.items.find(x => x.id === S.editId); if (!i || !ED.im) return;
  ED.mask = segment(ED.im, i.box).mask; ED.dirty = true; ED.keepOrig = false; drawEdit();
  $("#sMsg").textContent = "Back to the earlier cut-out. Tap Save to keep it.";
});
$("#bOrig").addEventListener("click", () => {
  if (!ED.im) return; ED.mask = fullMask(ED.im); ED.dirty = true; ED.keepOrig = true; drawEdit();
  $("#sMsg").textContent = "Keeping the original photo. Save to confirm.";
});
const closeSheet = () => { $("#sheet").classList.remove("on"); S.editId = null; ED.im = null; };
$("#sCancel").addEventListener("click", closeSheet);
$("#sheet").addEventListener("click", e => { if (e.target.id === "sheet") closeSheet(); });
$("#sSave").addEventListener("click", async () => {
  const i = S.items.find(x => x.id === S.editId); if (!i) return closeSheet();
  const oldColour = i.color || "";
  Object.assign(i, {name: $("#sName").value.trim() || "Piece", category: $("#sCat").value, color: $("#sColor").value.trim()});
  if (ED.dirty && ED.im) {
    const src = i.src || i.img;
    if (ED.keepOrig) Object.assign(i, {src, img: src, mask: "", noCut: true});
    else { const img = composeCard(ED.im, ED.mask, i.color); if (img) Object.assign(i, {src, img, mask: ED.mask.toDataURL("image/png"), noCut: false, cutV: CUT_V, cardV: CARD_V}); }
  } else if (i.color !== oldColour && i.mask && !i.noCut) {
    try { const img = composeCard(await loadImg(i.src || i.img), await loadImg(i.mask), i.color); if (img) i.img = img; } catch (e) {}
  }
  closeSheet(); renderCloset(); await putItem(i);
  if (Object.values(S.try.sel).includes(i.id)) renderStage();
});
$("#sDel").addEventListener("click", async () => {
  if ($("#sDel").textContent === "Delete") { $("#sDel").textContent = "Tap again to delete"; return; }
  const id = S.editId; closeSheet();
  S.items = S.items.filter(x => x.id !== id); renderCloset();
  for (const c in S.try.sel) if (S.try.sel[c] === id) { delete S.try.sel[c]; renderStage(); }
  await dbDel("items", id);
});

/* ================= me ================= */
function renderMe() {
  $("#refBox").innerHTML = S.profile.photo ? `<img src="${esc(S.profile.photo)}" alt="Your reference photo">` : `<div class="ph">No photo yet</div>`;
  $("#style").value = S.profile.style || "";
  $("#kstatus").textContent = getKey() ? "Key saved on this phone." : "No key yet.";
  $("#gstatus").textContent = getGKey() ? `Key saved on this phone (${getGModel()}).` : "No key yet.";
}
async function saveProfile(quiet) {
  const {photo = "", style = "", body = null, bodyKey = ""} = S.profile;
  try { await kvSet("profile", {photo, style, body, bodyKey}); if (!quiet) $("#mstatus").textContent = "Saved."; }
  catch (e) { if (!quiet) $("#mstatus").textContent = "Couldn't save."; }
}
$("#refIn").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try { S.profile.photo = await shrink(f, 900, 0.78); S.profile.body = null; S.profile.bodyKey = ""; renderMe(); await saveProfile(); }
  catch (err) { $("#mstatus").textContent = err.message; }
});
$("#saveMe").addEventListener("click", () => { S.profile.style = $("#style").value.trim(); saveProfile(); });

$("#saveKey").addEventListener("click", async () => {
  const k = $("#key").value.trim(), st = $("#kstatus");
  if (!k) { try { localStorage.removeItem("fc_key"); } catch (e) {} st.textContent = "Key removed."; return; }
  try { localStorage.setItem("fc_key", k); } catch (e) { st.textContent = "This browser won't store the key."; return; }
  $("#key").value = ""; st.textContent = "Checking…";
  try { await (await getClient()).models.retrieve(MODEL); st.textContent = "Connected to Claude ✓"; }
  catch (e) { st.textContent = aiError(e); }
});

$("#saveGKey").addEventListener("click", async () => {
  const k = $("#gkey").value.trim(), st = $("#gstatus");
  if (!k) { try { localStorage.removeItem("fc_gkey"); localStorage.removeItem("fc_gmodel"); localStorage.removeItem("fc_gauth"); } catch (e) {} st.textContent = "Key removed."; return; }
  try { localStorage.setItem("fc_gkey", k); localStorage.removeItem("fc_gauth"); } catch (e) { st.textContent = "This browser won't store the key."; return; }
  $("#gkey").value = ""; st.textContent = "Checking…";
  try { st.textContent = `Try-on ready ✓ (${await pickImageModel()})`; }
  catch (e) { st.textContent = tryError(e); }
});

/* backup */
$("#exportBtn").addEventListener("click", async () => {
  const st = $("#bstatus");
  const data = JSON.stringify({app: "fit-check", version: 1, exported: Date.now(), profile: S.profile, items: S.items.filter(i => !i.tagging), saved: S.saved});
  const file = new File([data], "fit-check-backup.json", {type: "application/json"});
  try {
    if (navigator.canShare?.({files: [file]})) { await navigator.share({files: [file]}); st.textContent = "Backup ready — choose Save to Files."; return; }
  } catch (e) { if (e.name === "AbortError") return; }
  const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000); st.textContent = "Backup downloaded.";
});
$("#importIn").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  const st = $("#bstatus"); st.textContent = "Importing…";
  try {
    const d = JSON.parse(await f.text());
    const okImg = v => typeof v === "string" && v.startsWith("data:image/");
    const items = (Array.isArray(d.items) ? d.items : []).filter(i => i && typeof i.id === "string" && okImg(i.img))
      .map(i => ({...i, category: normCat(i.category), name: String(i.name || "Piece")}));
    const saved = (Array.isArray(d.saved) ? d.saved : []).filter(l => l && typeof l.id === "string" && Array.isArray(l.itemIds));
    for (const i of items) await dbPut("items", i);
    for (const l of saved) await dbPut("saved", l);
    if (d.profile && (okImg(d.profile.photo) || d.profile.style)) {
      S.profile = {photo: okImg(d.profile.photo) ? d.profile.photo : S.profile.photo, style: String(d.profile.style || S.profile.style || "")};
      await kvSet("profile", S.profile);
    }
    await load();
    st.textContent = `Imported ${items.length} pieces and ${saved.length} saved looks.`;
  } catch (err) { st.textContent = "That file isn't a Fit Check backup."; }
});

/* ================= try on ================= */
// drawn first → last (later pieces sit on top)
const LAYERS = ["pants", "shorts", "shoes", "tshirt", "buttonup", "belt", "tie", "quarterzip", "outerwear", "other"];
const DEF_BODY = {neck: [500, 185], shoulderL: [333, 232], shoulderR: [667, 232], waist: [500, 450], hipL: [362, 510], hipR: [638, 510], ankle: [500, 905], feet: 945};
const MANNEQUIN = `<svg class="base" viewBox="0 0 600 1000" preserveAspectRatio="none" aria-label="Stand-in figure — add your photo in Me"><rect width="600" height="1000" fill="#1d1d20"/>
  <circle cx="300" cy="105" r="58" fill="#34343a"/><path fill="#34343a" d="M264 160h72l4 36q58 8 66 40l26 236q2 20-14 22l-18-190h-10l-6 180q8 50 2 90l-18 335 16 36h-66l-4-36-12-325h-12l-12 325-4 36h-66l16-36-18-335q-6-40 2-90l-6-180h-10l-18 190q-16-2-14-22l26-236q8-32 66-40z"/></svg>`;
const bodyKey = p => p ? p.length + ":" + p.slice(-32) : "";
function cleanBody(r) {
  if (!r || typeof r !== "object") return null;
  const b = {}, pt2 = v => Array.isArray(v) && v.length === 2 && v.every(n => isFinite(+n)) ? v.map(n => Math.max(0, Math.min(1000, +n))) : null;
  for (const k of ["neck", "shoulderL", "shoulderR", "waist", "hipL", "hipR", "ankle"]) b[k] = pt2(r[k]) || DEF_BODY[k];
  b.feet = isFinite(+r.feet) ? Math.max(0, Math.min(1000, +r.feet)) : Math.min(1000, b.ankle[1] + 40);
  return b;
}
let bodyBusy = false;
async function ensureBody() {
  const p = S.profile.photo;
  if (!p || !getKey() || bodyBusy || (S.profile.body && S.profile.bodyKey === bodyKey(p))) return;
  bodyBusy = true; const st = $("#tstatus"); st.className = "status"; st.textContent = "Lining up your shoulders, waist and feet…";
  try {
    const r = await ask({system: "You locate body landmarks in a person's reference photo for a virtual try-on tool. Locate body points ONLY. Do not look at, describe or comment on the face, skin, hair or appearance. L and R mean the left and right side of the IMAGE.",
      content: [img64(p), {type: "text", text: "Locate the body landmarks."}], schema: BODY_SCHEMA, effort: "low", maxTokens: 3000});
    const b = cleanBody(r);
    if (b && S.profile.photo === p) {
      S.profile.body = b; S.profile.bodyKey = bodyKey(p); saveProfile(true); renderStage();
      st.textContent = r.fullBody === false ? "Tip: a head-to-shoes photo lines pieces up best." : "";
    }
  } catch (e) { st.textContent = "Couldn't map your photo — pieces use standard placement. Drag to adjust."; }
  bodyBusy = false;
}
function place(cat, ar, B, Sw, Sh) {
  const P = k => [B[k][0] / 1000 * Sw, B[k][1] / 1000 * Sh];
  const [, ny] = P("neck"), sL = P("shoulderL"), sR = P("shoulderR"), [wx, wy] = P("waist"), hL = P("hipL"), hR = P("hipR"), [ax, ay] = P("ankle"), fy = B.feet / 1000 * Sh;
  const span = Math.max(Math.abs(sR[0] - sL[0]), .12 * Sw), hip = Math.max(Math.abs(hR[0] - hL[0]), .1 * Sw), mx = (sL[0] + sR[0]) / 2;
  let w, cx = mx, top;
  if (cat === "tshirt" || cat === "buttonup") { w = span * 1.7; top = ny - w * ar * .03; }
  else if (cat === "quarterzip") { w = span * 1.8; top = ny - w * ar * .04; }
  else if (cat === "outerwear") { w = span * 1.95; top = ny - w * ar * .05; }
  else if (cat === "pants" || cat === "shorts") { const leg = Math.max(ay - wy, .2 * Sh); w = ar > 1.5 ? leg * 1.04 / ar : hip * 1.5; cx = wx; top = wy - w * ar * .02; }
  else if (cat === "shoes") { w = hip * 1.35; cx = ax; top = fy - w * ar * .9; }
  else if (cat === "tie") { w = span * .22; top = ny; }
  else if (cat === "belt") { w = hip * 1.15; cx = wx; top = wy - w * ar / 2; }
  else { w = span * .5; cx = Math.max(sL[0], sR[0]) + span * .1; top = (wy + hR[1]) / 2; }
  return {cx, top, w, ar};
}
const selected = () => LAYERS.map(c => S.items.find(i => i.id === S.try.sel[c])).filter(Boolean);
function renderTry() { renderRack(); renderWearing(); renderStage(); }
function renderRack() {
  const counts = {}; S.items.forEach(i => { if (!i.tagging) counts[i.category] = (counts[i.category] || 0) + 1; });
  const cats = CATS.filter(c => counts[c]);
  if (cats.length && !cats.includes(S.try.cat)) S.try.cat = cats[0];
  $("#tcats").innerHTML = cats.map(c => `<button class="chip" data-tc="${c}" aria-pressed="${S.try.cat === c}">${esc(CAT_LABEL[c])} ${counts[c]}</button>`).join("");
  const list = S.items.filter(i => !i.tagging && i.category === S.try.cat);
  $("#rack").innerHTML = list.length ? list.map(i => `<button class="pick" data-pick="${esc(i.id)}" aria-pressed="${S.try.sel[i.category] === i.id}" aria-label="${esc(i.name)}"><img src="${esc(i.img)}" alt=""></button>`).join("")
    : `<div class="empty" style="width:min(100vw - 40px,320px)">Add clothes in Closet to start trying things on.</div>`;
}
function renderWearing() {
  const on = selected();
  $("#wearing").innerHTML = on.length ? on.map(i => `<button class="ghost" data-off="${esc(i.id)}" aria-label="Take off ${esc(i.name)}">${esc(i.name)} ✕</button>`).join("") : `<span class="note">Nothing yet — tap a piece above.</span>`;
  $("#tcount").textContent = on.length ? `${on.length} piece${on.length === 1 ? "" : "s"} on` : "Nothing on";
}
function toggleWear(id) {
  const it = S.items.find(i => i.id === id); if (!it) return;
  const c = it.category;
  if (S.try.sel[c] === id) { delete S.try.sel[c]; if (S.try.active === id) S.try.active = null; }
  else {
    S.try.sel[c] = id; S.try.active = id;
    if (c === "pants") delete S.try.sel.shorts;
    if (c === "shorts") delete S.try.sel.pants;
  }
  S.pick = null; S.try.ai = null; $("#verdict").innerHTML = "";
  renderRack(); renderWearing(); renderStage();
}
$("#tcats").addEventListener("click", e => { const b = e.target.closest("[data-tc]"); if (b) { S.try.cat = b.dataset.tc; renderRack(); } });
$("#rack").addEventListener("click", e => { const b = e.target.closest("[data-pick]"); if (b) toggleWear(b.dataset.pick); });
$("#wearing").addEventListener("click", e => { const b = e.target.closest("[data-off]"); if (b) toggleWear(b.dataset.off); });
$("#tclear").addEventListener("click", () => { S.try.sel = {}; S.try.active = null; S.pick = null; S.try.ai = null; $("#verdict").innerHTML = ""; $("#tstatus").textContent = ""; renderTry(); });

let stageTok = 0;
async function renderStage() {
  const tok = ++stageTok, st = $("#stage"), photo = S.profile.photo;
  const busy = S.try.aiBusy ? `<div class="tbusy"><span><i class="spin"></i>Dressing you…</span></div>` : "";
  renderAiBtns();
  if (S.try.ai && S.try.showAi) {
    const im = await loadImg(S.try.ai).catch(() => null);
    if (tok !== stageTok) return;
    if (im) {
      const [w, h] = dimsOf(im);
      st.style.aspectRatio = `${w} / ${h}`; st.style.width = `min(100%, calc(72vh * ${(w / h).toFixed(4)}))`;
      st.innerHTML = `<img class="base" src="${esc(S.try.ai)}" alt="You wearing this outfit">` + busy;
      S.try.base = {}; renderAdj(); return;
    }
  }
  let Sw = 600, Sh = 1000, base = MANNEQUIN;
  if (photo) {
    const im = await loadImg(photo).catch(() => null);
    if (im) { [Sw, Sh] = dimsOf(im); base = `<img class="base" src="${esc(photo)}" alt="You">`; }
  }
  const B = photo && S.profile.body ? S.profile.body : DEF_BODY;
  const on = selected(), cuts = await Promise.all(on.map(i => cutFor(i).catch(() => null)));
  if (tok !== stageTok) return;
  S.try.dims = {Sw, Sh}; S.try.base = {};
  st.style.aspectRatio = `${Sw} / ${Sh}`;
  st.style.width = `min(100%, calc(72vh * ${(Sw / Sh).toFixed(4)}))`;
  st.innerHTML = base + on.map((it, k) => {
    if (!cuts[k]) return "";
    S.try.base[it.id] = place(it.category, cuts[k].ar, B, Sw, Sh);
    return `<img class="layer" data-lid="${esc(it.id)}" src="${esc(cuts[k].url)}" alt="${esc(it.name)}" draggable="false">`;
  }).join("") + busy;
  positionLayers(); renderAdj();
}
function positionLayers() {
  const {Sw, Sh} = S.try.dims;
  $("#stage").querySelectorAll(".layer").forEach(el => {
    const b = S.try.base[el.dataset.lid], a = S.try.adj[el.dataset.lid] || {dx: 0, dy: 0, s: 1}; if (!b) return;
    const w = b.w * a.s, hh = w * b.ar, cy = b.top + b.w * b.ar / 2 + a.dy * Sh, cx = b.cx + a.dx * Sw;
    el.style.left = (cx - w / 2) / Sw * 100 + "%"; el.style.top = (cy - hh / 2) / Sh * 100 + "%"; el.style.width = w / Sw * 100 + "%";
    el.classList.toggle("on", S.try.active === el.dataset.lid);
  });
}
function renderAdj() {
  const it = S.items.find(i => i.id === S.try.active && S.try.base[i.id]);
  $("#adj").hidden = !it; if (!it) return;
  $("#adjName").textContent = it.name;
  $("#size").value = Math.round((S.try.adj[it.id]?.s || 1) * 100);
}
const adjOf = id => S.try.adj[id] || (S.try.adj[id] = {dx: 0, dy: 0, s: 1});
let drag = null;
$("#stage").addEventListener("pointerdown", e => {
  const el = e.target.closest(".layer");
  if (!el) { if (S.try.active) { S.try.active = null; positionLayers(); renderAdj(); } return; }
  e.preventDefault(); el.setPointerCapture(e.pointerId);
  const a = adjOf(el.dataset.lid); S.try.active = el.dataset.lid;
  drag = {id: el.dataset.lid, x: e.clientX, y: e.clientY, dx: a.dx, dy: a.dy, rect: $("#stage").getBoundingClientRect()};
  positionLayers(); renderAdj();
});
$("#stage").addEventListener("pointermove", e => {
  if (!drag) return; const a = adjOf(drag.id);
  a.dx = drag.dx + (e.clientX - drag.x) / drag.rect.width; a.dy = drag.dy + (e.clientY - drag.y) / drag.rect.height;
  positionLayers();
});
["pointerup", "pointercancel"].forEach(t => $("#stage").addEventListener(t, () => { drag = null; }));
$("#size").addEventListener("input", () => { if (!S.try.active) return; adjOf(S.try.active).s = +$("#size").value / 100; positionLayers(); });
$("#adjReset").addEventListener("click", () => { if (S.try.active) { delete S.try.adj[S.try.active]; positionLayers(); renderAdj(); } });

function renderAiBtns() {
  const b = $("#tryme"), f = $("#tflip");
  b.disabled = S.try.aiBusy;
  b.innerHTML = S.try.aiBusy ? `<span class="spin"></span><span>Dressing you…</span>` : `${SPARK}<span>${S.try.ai ? "Redo try-on" : "Try it on me"}</span>`;
  f.hidden = !S.try.ai || S.try.aiBusy;
  f.textContent = S.try.showAi ? "Show quick preview" : "Show try-on";
}
$("#tryme").addEventListener("click", async () => {
  const st = $("#tstatus"); st.className = "status";
  const on = selected();
  if (on.length < 2) { st.className = "status err"; st.textContent = "Put on at least two pieces first."; return; }
  const sig = on.map(i => i.id).join(",");
  S.try.aiBusy = true; st.textContent = "Making a realistic picture — this takes about 20 seconds."; renderStage();
  try {
    const img = await tryOn({itemIds: on.map(i => i.id), tip: S.pick?.tip || ""});
    if (selected().map(i => i.id).join(",") === sig) {
      S.try.ai = img; S.try.showAi = true; st.textContent = "";
      if (S.pick) { S.pick.tryon = img; S.pick.tryV = TRY_V; $("#verdict").innerHTML = lookCard(S.pick, 0, false, true); fillRings($("#verdict")); }
    }
  } catch (e) { st.className = "status err"; st.textContent = tryError(e); }
  S.try.aiBusy = false; renderStage();
});
$("#tflip").addEventListener("click", () => { S.try.showAi = !S.try.showAi; renderStage(); });
const newPick = extra => ({id: newId("l"), title: "My pick", why: "", tip: "", occasion: "Your pick", score: 0, palette: [], itemIds: selected().map(i => i.id), ...(S.try.ai ? {tryon: S.try.ai, tryV: TRY_V} : {}), ...extra});
$("#rate").addEventListener("click", async () => {
  const st = $("#tstatus"); st.className = "status";
  const on = selected();
  if (on.length < 2) { st.className = "status err"; st.textContent = "Put on at least two pieces first."; return; }
  if (!getKey()) { st.className = "status err"; st.textContent = "Add your Claude API key in the Me tab first."; return; }
  const btn = $("#rate"); btn.disabled = true; btn.innerHTML = `<span class="spin"></span><span>Judging…</span>`;
  const f = (v, d = "?") => v || d;
  const others = S.items.filter(i => !i.tagging && !on.includes(i)).map(i => `${i.name} (${CAT_LABEL[i.category] || i.category})`).join("; ");
  const content = [];
  on.forEach((i, k) => content.push({type: "text", text: `Piece ${k + 1}: ${i.name} | ${CAT_LABEL[i.category] || i.category} | colour: ${f(i.color)} | pattern: ${f(i.pattern)} | fabric: ${f(i.material)} | fit: ${f(i.fit)} | formality: ${f(i.formality)}/5`}, img64(i.img)));
  content.push({type: "text", text: `Their style: ${S.profile.style || "not given"}\nOther pieces they own: ${others || "none"}\n\nJudge this outfit.`});
  try {
    const r = await ask({system: "You are an elite personal stylist judging an outfit the person put together themselves from their own closet. Judge colour story, proportion, formality match and texture. Be honest and specific; talk only about the clothes.",
      content, schema: RATE_SCHEMA, effort: "medium", maxTokens: 8000});
    S.pick = newPick({title: String(r.title || "My pick"), why: String(r.why || ""), tip: String(r.tip || ""),
      score: Math.max(0, Math.min(10, Math.round(+r.score || 0))), palette: (r.palette || []).map(String).filter(c => HEX.test(c)).slice(0, 4)});
    $("#verdict").innerHTML = lookCard(S.pick, 0, true, true); fillRings($("#verdict")); st.textContent = "";
  } catch (e) { st.className = "status err"; st.textContent = aiError(e); }
  btn.disabled = false; btn.textContent = "Rate this fit";
});
$("#tsave").addEventListener("click", async () => {
  const st = $("#tstatus"); st.className = "status";
  if (selected().length < 2) { st.className = "status err"; st.textContent = "Put on at least two pieces first."; return; }
  if (!S.pick) S.pick = newPick();
  if (S.try.ai) Object.assign(S.pick, {tryon: S.try.ai, tryV: TRY_V});
  await setHeart(S.pick.id, true);
  st.textContent = "Saved to your looks.";
});
function tryLook(id) {
  const l = S.looks.find(x => x.id === id) || S.saved.find(x => x.id === id); if (!l) return;
  S.try.sel = {}; S.try.adj = {}; S.try.active = null; S.pick = null; S.try.ai = null; $("#verdict").innerHTML = "";
  (l.itemIds || []).map(i => S.items.find(x => x.id === i)).filter(Boolean).forEach(i => { if (!S.try.sel[i.category]) S.try.sel[i.category] = i.id; });
  show("try");
}

/* ================= outfits & saved ================= */
$("#occ").innerHTML = OCCASIONS.map(o => `<button class="chip" data-o="${esc(o)}" aria-pressed="${o === S.occ}">${esc(o)}</button>`).join("");
$("#occ").addEventListener("click", e => {
  const b = e.target.closest("[data-o]"); if (!b) return;
  S.occ = b.dataset.o; $("#occ").querySelectorAll(".chip").forEach(c => c.setAttribute("aria-pressed", c === b));
});
const isSaved = id => S.saved.some(s => s.id === id);
function ring(score) {
  if (!+score) return "";
  const s = Math.max(1, Math.min(10, Math.round(+score))), C = 2 * Math.PI * 23;
  return `<div class="ring" aria-label="Style score ${s} out of 10"><svg viewBox="0 0 56 56"><circle class="tr" cx="28" cy="28" r="23"/>
    <circle class="val" cx="28" cy="28" r="23" stroke-dasharray="${C}" stroke-dashoffset="${C}" data-off="${C * (1 - s / 10)}"/></svg><b>${s}</b></div>`;
}
function lookCard(l, i, animate, inTry) {
  const pieces = (l.itemIds || []).map(id => S.items.find(x => x.id === id)).filter(Boolean)
    .sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category));
  const on = isSaved(l.id);
  const busy = S.trying.has(l.id), showTry = l.tryon && !S.orig.has(l.id);
  const me = busy ? `<div class="me trying">${S.profile.photo ? `<img src="${esc(S.profile.photo)}" alt="">` : ""}<span><i class="spin"></i>Dressing you…</span></div>`
    : showTry ? `<img class="me" src="${esc(l.tryon)}" alt="You wearing ${esc(l.title)}">`
    : S.profile.photo ? `<img class="me" src="${esc(S.profile.photo)}" alt="You">` : `<div class="me" style="display:grid;place-items:center;color:var(--mute);font-size:14px;text-align:center;padding:10px">Add your photo in Me</div>`;
  const pal = (l.palette || []).filter(c => HEX.test(c)).slice(0, 4);
  return `<article class="look glass${animate ? " rise" : ""}" style="--d:${i * 110}ms">
    <div class="board" data-board="${esc(l.id)}">${me}<div class="stack n${pieces.length}">${pieces.map(p => `<img src="${esc(p.img)}" alt="${esc(p.name)}">`).join("")}</div>
      <button class="heart" data-heart="${esc(l.id)}" aria-pressed="${on}" aria-label="${on ? "Remove from saved" : "Save this look"}">${HEART}</button></div>
    <div class="txt"><div class="hd"><div>${l.occasion ? `<div class="occ">${esc(l.occasion)}</div>` : ""}${S.renaming === l.id
      ? `<form class="rename" data-rename="${esc(l.id)}"><input name="t" value="${esc(S.renameVal ?? l.title)}" maxlength="60" aria-label="Look name" enterkeyhint="done"><button>Save</button></form>`
      : `<h3>${esc(l.title)} <button class="pen" data-ren="${esc(l.id)}" aria-label="Rename this look"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg></button></h3>`}
      ${pal.length ? `<div class="pal">${pal.map(c => `<i style="background:${c}" title="${c}"></i>`).join("")}</div>` : ""}</div>${ring(l.score)}</div>
      <p>${esc(l.why)}</p>${l.tip ? `<p class="tip">Tip: ${esc(l.tip)}</p>` : ""}
      <div class="pieces">${pieces.length ? pieces.map(p => `<span>${esc(p.name)}</span>`).join("") : `<span>These pieces were removed from your closet</span>`}</div>
      ${pieces.length && !inTry ? `<div class="row tryrow"><button class="ghost" data-try="${esc(l.id)}"${busy ? " disabled" : ""}>${busy ? `<span class="spin"></span>Trying it on…` : l.tryon ? "Redo try-on" : `${SPARK}Try it on me`}</button>
      ${l.tryon && !busy ? `<button class="ghost" data-flip="${esc(l.id)}">${showTry ? "Show original" : "Show try-on"}</button>` : ""}<button class="ghost" data-swap="${esc(l.id)}">Swap pieces</button></div>` : ""}
      <p class="note tryst" data-tryst="${esc(l.id)}" role="status">${esc(l.tryErr || "")}</p></div></article>`;
}
function fillRings(root) {
  requestAnimationFrame(() => requestAnimationFrame(() =>
    root.querySelectorAll(".ring .val").forEach(c => c.style.strokeDashoffset = c.dataset.off)));
}
function renderLooks(animate) {
  const el = $("#looks"), keep = el.scrollLeft;
  el.innerHTML = S.looks.map((l, i) => lookCard(l, i, animate)).join("");
  const dots = $("#dots");
  dots.hidden = S.looks.length < 2;
  dots.innerHTML = `<button class="ghost" id="prev" aria-label="Previous look">‹</button>${S.looks.map(() => "<i></i>").join("")}<button class="ghost" id="next" aria-label="Next look">›</button>`;
  el.scrollLeft = animate ? 0 : keep;
  syncDots(); fillRings(el);
}
function current() {
  const el = $("#looks"), cards = [...el.children];
  if (!cards.length) return 0;
  const mid = el.scrollLeft + el.clientWidth / 2;
  let best = 0, d = Infinity;
  cards.forEach((c, i) => { const dd = Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid); if (dd < d) { d = dd; best = i; } });
  return best;
}
function syncDots() { const k = current(); $("#dots").querySelectorAll("i").forEach((d, i) => d.classList.toggle("on", i === k)); }
function go(step) { const cards = $("#looks").children, k = Math.max(0, Math.min(cards.length - 1, current() + step)); cards[k]?.scrollIntoView({behavior: "smooth", inline: "center", block: "nearest"}); }
$("#looks").addEventListener("scroll", () => requestAnimationFrame(syncDots), {passive: true});
$("#dots").addEventListener("click", e => { if (e.target.id === "prev") go(-1); if (e.target.id === "next") go(1); });
$("#looks").addEventListener("keydown", e => { if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); });

function renderSaved() {
  $("#saved").innerHTML = S.saved.length ? S.saved.map((l, i) => lookCard(l, i, false)).join("")
    : `<div class="empty">No saved looks yet. Tap the heart — or double-tap any outfit photo — to keep it here.</div>`;
  $("#scount").textContent = `${S.saved.length} saved`;
  fillRings($("#saved"));
}
function syncHearts() {
  document.querySelectorAll("[data-heart]").forEach(b => {
    const on = isSaved(b.dataset.heart);
    b.setAttribute("aria-pressed", on); b.setAttribute("aria-label", on ? "Remove from saved" : "Save this look");
  });
}
async function setHeart(id, want) {
  const was = isSaved(id);
  if (want === was) return;
  const look = S.looks.find(l => l.id === id) || S.saved.find(l => l.id === id) || (S.pick?.id === id ? S.pick : null);
  if (!look) return;
  if (was) S.saved = S.saved.filter(s => s.id !== id);
  else S.saved.unshift({...look, tryErr: undefined, saved: Date.now()});
  syncHearts(); renderSaved();
  try { if (was) await dbDel("saved", id); else await dbPut("saved", {...look, tryErr: undefined, saved: Date.now()}); }
  catch (e) { $("#ostatus").textContent = "Couldn't update saved looks."; }
}
function burst(board) {
  const b = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  b.setAttribute("viewBox", "0 0 24 24"); b.classList.add("burst");
  b.innerHTML = `<path d="${HEART_PATH}"/>`;
  board.appendChild(b); setTimeout(() => b.remove(), 850);
}
const rerender = () => {
  const a = document.activeElement, typing = a?.closest?.("[data-rename]") ? a.closest(".view") : null;
  renderLooks(false); renderSaved();
  if (typing && S.renaming) { const inp = typing.querySelector(`[data-rename="${CSS.escape(S.renaming)}"] input`); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } }
};
async function runTryOn(id) {
  if (S.trying.has(id)) return;
  const copies = [...S.looks, ...S.saved].filter(l => l.id === id);
  if (!copies.length) return;
  copies.forEach(l => delete l.tryErr);
  S.trying.add(id); S.orig.delete(id); rerender();
  try {
    const img = await tryOn(copies[0]);
    copies.forEach(l => { l.tryon = img; l.tryV = TRY_V; });
    const s = S.saved.find(l => l.id === id);
    if (s) await dbPut("saved", s);
  } catch (e) { copies.forEach(l => l.tryErr = tryError(e)); }
  S.trying.delete(id); rerender();
}
document.addEventListener("submit", async e => {
  const f = e.target.closest("[data-rename]"); if (!f) return;
  e.preventDefault();
  const id = f.dataset.rename, t = f.t.value.trim();
  S.renaming = null; S.renameVal = null;
  if (t) [...S.looks, ...S.saved].filter(l => l.id === id).forEach(l => l.title = t);
  rerender();
  const s = S.saved.find(l => l.id === id);
  if (t && s) { try { await dbPut("saved", s); } catch (err) { $("#ostatus").textContent = "Couldn't save the new name."; } }
});
document.addEventListener("keydown", e => { if (e.key === "Escape" && S.renaming) { S.renaming = null; S.renameVal = null; rerender(); } });
document.addEventListener("input", e => { if (e.target.closest("[data-rename]")) S.renameVal = e.target.value; });
let lastTap = {t: 0, id: ""};
document.addEventListener("click", e => {
  const rb = e.target.closest("[data-ren]");
  if (rb) {
    const view = rb.closest(".view"); S.renaming = rb.dataset.ren; S.renameVal = null; rerender();
    const inp = view.querySelector(`[data-rename="${CSS.escape(S.renaming)}"] input`); inp?.focus(); inp?.select(); return;
  }
  if (e.target.closest("[data-rename]")) return;
  const sw = e.target.closest("[data-swap]");
  if (sw) { tryLook(sw.dataset.swap); return; }
  const tb = e.target.closest("[data-try]");
  if (tb) { runTryOn(tb.dataset.try); return; }
  const fb = e.target.closest("[data-flip]");
  if (fb) { const id = fb.dataset.flip; S.orig.has(id) ? S.orig.delete(id) : S.orig.add(id); rerender(); return; }
  const hb = e.target.closest("[data-heart]");
  if (hb) { const id = hb.dataset.heart; setHeart(id, !isSaved(id)); if (isSaved(id)) burst(hb.closest(".board")); return; }
  const board = e.target.closest("[data-board]");
  if (!board) return;
  const now = Date.now(), id = board.dataset.board;
  if (lastTap.id === id && now - lastTap.t < 320) { burst(board); setHeart(id, true); lastTap = {t: 0, id: ""}; }
  else lastTap = {t: now, id};
});

let scanTimer = null;
function scanning(on, items) {
  const el = $("#scan");
  clearInterval(scanTimer);
  if (!on) { el.hidden = true; return; }
  $("#scanThumbs").innerHTML = items.slice(0, 8).map(i => `<img src="${esc(i.img)}" alt="">`).join("");
  let k = 0; $("#scanMsg").textContent = SCAN_MSGS[0];
  scanTimer = setInterval(() => { k = (k + 1) % SCAN_MSGS.length; $("#scanMsg").textContent = SCAN_MSGS[k]; }, 2400);
  el.hidden = false;
}

const STYLIST = `You are an elite personal stylist (think top fashion-magazine editor) building outfits from ONLY the clothes in the person's closet.

PRIVACY RULE — follow strictly: if a photo of the person is included, use it ONLY to see their overall build, height and proportions and the kind of clothes they already wear. Do NOT look at, analyse, describe or base any choice on their face, facial features, skin, complexion, hair or attractiveness, and never mention any of these. Talk only about the clothes and how they work together.

Think like a stylist:
- Colour: a deliberate colour story per outfit — tonal, neutral base + one accent, or complementary contrast. Avoid muddy or clashing combos.
- Proportion: balance volume (oversized top with slimmer bottom, cropped top with wide-leg); mind where the waist sits.
- Formality: every piece within about one formality level of the occasion and of each other.
- Texture and pattern: mix fabrics for depth; at most one loud pattern unless patterns share a colour.
- Practicality: match warmth to the occasion and any weather mentioned.
- Completeness: a shirt (t-shirt, button-up or quarter zip) + pants or shorts, plus shoes, and a jacket, belt or tie whenever they suit the occasion and the closet has them. A quarter zip or jacket can layer over a shirt. Ties go only with button-ups; a belt goes with pants or shorts that have belt loops.
- Variety: each outfit genuinely different; reuse a piece only if the closet is small.
Trust the photos over the text tags when they disagree. Use item ids exactly as given. Score honestly: 10 = flawless for this occasion.
Give 3 to 4 outfits, best first.`;

$("#go").addEventListener("click", async () => {
  const st = $("#ostatus"); st.className = "status"; st.textContent = "";
  if (!getKey()) { st.className = "status err"; st.textContent = "Add your Claude API key in the Me tab first."; return; }
  const items = S.items.filter(i => !i.tagging);
  const has = cs => items.some(i => cs.includes(i.category));
  if (!has(TOPS) || !has(BOTTOMS)) {
    st.className = "status err"; st.textContent = "Add at least one shirt and one pair of pants or shorts in Closet first."; return;
  }
  const f = (v, d = "?") => v || d;
  const pics = items.slice(0, 60);
  const list = items.map(i => `- id ${i.id}: ${i.name} | ${CAT_LABEL[i.category] || i.category} | colour: ${f(i.color)} | pattern: ${f(i.pattern)} | fabric: ${f(i.material)} | fit: ${f(i.fit)} | formality: ${f(i.formality)}/5 | style: ${f(i.style)} | warmth: ${f(i.warmth)}`).join("\n");
  const content = [];
  if (S.profile.photo) content.push({type: "text", text: "Photo of the person (build and proportions only — see privacy rule):"}, img64(S.profile.photo));
  pics.forEach(p => content.push({type: "text", text: `Item ${p.id}:`}, img64(p.img)));
  content.push({type: "text", text: `Occasion: ${S.occ}\nExtra request: ${$("#extra").value.trim() || "none"}\nWhat the person says about their style: ${S.profile.style || "not given"}\n\nCloset:\n${list}`});

  const btn = $("#go"); btn.disabled = true; btn.innerHTML = `<span class="spin"></span><span>Styling you…</span>`;
  S.looks = []; renderLooks(false); scanning(true, items);
  try {
    const r = await ask({system: STYLIST, content, schema: OUTFIT_SCHEMA, effort: "high", maxTokens: 32000});
    const ids = new Set(items.map(i => i.id));
    S.looks = (r.outfits || []).map(o => ({id: newId("l"), occasion: S.occ,
      title: String(o.title || "Look"), why: String(o.why || ""), tip: String(o.tip || ""),
      score: Math.max(0, Math.min(10, Math.round(+o.score || 0))),
      palette: (o.palette || []).map(String).filter(c => HEX.test(c)).slice(0, 4),
      itemIds: (o.itemIds || []).map(String).filter(id => ids.has(id))})).filter(o => o.itemIds.length >= 2);
    const note = typeof r.closetNote === "string" && r.closetNote.trim() ? ` Closet upgrade: ${r.closetNote.trim()}` : "";
    st.textContent = S.looks.length ? `${S.looks.length} looks for ${S.occ.toLowerCase()} — swipe through, double-tap to save.${note}` : "Claude couldn't build a full outfit — try adding more pieces.";
  } catch (e) { st.className = "status err"; st.textContent = aiError(e); }
  scanning(false);
  btn.disabled = false; btn.innerHTML = `${SPARK}<span>${S.looks.length ? "Style me again" : "Style me"}</span>`;
  renderLooks(true);
  if (S.looks.length) $("#looks").scrollIntoView({behavior: "smooth", block: "start"});
  autoTryOn(S.looks.map(l => l.id));
});
// after Claude styles you, dress your photo in every look (two at a time)
async function autoTryOn(ids) {
  if (!ids.length) return;
  if (!getGKey() || !S.profile.photo) {
    $("#ostatus").textContent += getGKey() ? " Add a photo of yourself in Me to see these on you." : " Add your Gemini key in Me to see these on you.";
    return;
  }
  const queue = [...ids];
  const worker = async () => { while (queue.length) { const id = queue.shift(); if (S.looks.some(l => l.id === id) && !S.looks.find(l => l.id === id).tryon) await runTryOn(id); } };
  await Promise.all([worker(), worker()]);
}

/* ================= start ================= */
// put pieces cut out before the grey cards onto the new card colour, reusing their saved cut-out
async function recard() {
  for (const i of S.items.filter(i => i.src && i.mask && !i.noCut && (i.cardV || 0) < CARD_V)) {
    try {
      const img = composeCard(await loadImg(i.src || i.img), await loadImg(i.mask), i.color);
      if (img) { Object.assign(i, {img, cardV: CARD_V}); await putItem(i); renderCloset(); }
    } catch (e) {}
  }
}
// Saved looks whose try-on picture was made before the length fix get redone once, two at a time.
async function redoOldTryOns() {
  const old = S.saved.filter(l => l.tryon && (l.tryV || 1) < TRY_V && (l.itemIds || []).some(id => S.items.some(i => i.id === id)));
  if (!old.length || !getGKey() || !S.profile.photo) return;
  const st = $("#sstatus"), total = old.length; let done = 0;
  const say = () => { st.textContent = done < total ? `Fixing the length on ${total} older try-on picture${total === 1 ? "" : "s"}… ${done} of ${total} done.` : `Fixed ${total} older try-on picture${total === 1 ? "" : "s"}.`; };
  say();
  const queue = old.map(l => l.id);
  const worker = async () => { while (queue.length) { await runTryOn(queue.shift()); done++; say(); } };
  await Promise.all([worker(), worker()]);
  const failed = S.saved.filter(l => l.tryErr).length;
  if (failed) st.textContent = `Fixed ${total - failed} of ${total}. The rest show why under their picture — tap Redo try-on to retry.`;
}
async function load() {
  const [items, saved, profile] = await Promise.all([dbAll("items"), dbAll("saved"), kvGet("profile")]);
  S.items = items.map(i => ({...i, category: normCat(i.category)})).sort((a, b) => (b.added || 0) - (a.added || 0));
  S.saved = saved.sort((a, b) => (b.saved || 0) - (a.saved || 0));
  if (profile) S.profile = {photo: "", style: "", ...profile};
  renderCloset(); renderMe(); renderSaved(); renderLooks(false);
}
/* ================= updates =================
   iPhone home-screen apps can keep showing an old copy of the page. Each time the app opens (or comes back
   to the front) it asks GitHub for the newest page, and if that names a newer app.js it reloads onto it. */
const APP_V = new URL(import.meta.url).searchParams.get("v") || "?";
$("#appver").textContent = `Fit Check version ${APP_V}`;
async function checkForUpdate() {
  try {
    const html = await (await fetch(`./?check=${Date.now()}`, {cache: "no-store"})).text();
    const latest = html.match(/app\.js\?v=(\w+)/)?.[1];
    if (!latest || latest === APP_V) return;
    if (sessionStorage.getItem("fc_upd") === latest) return;   // tried once already; don't loop
    sessionStorage.setItem("fc_upd", latest);
    location.replace(`./?v=${latest}`);
  } catch (e) {}
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkForUpdate(); });
checkForUpdate();
(async () => {
  try { navigator.storage?.persist?.(); } catch (e) {}
  try { await load(); } catch (e) { $("#cstatus").textContent = "This browser can't store your closet."; }
  show(!getKey() || !S.profile.photo ? "me" : S.items.length < 2 ? "closet" : "outfits");
  recard();
  redoOldTryOns();
  if (needsCut().length) $("#cstatus").textContent = "New, sharper cut-outs: tap Clean up to redo your pieces (the first one downloads the cutter, about 40 MB).";
})();
