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

const S = {items: [], profile: {photo: "", style: ""}, saved: [], occ: "Everyday", cat: "all", looks: [], editId: null, trying: new Set(), orig: new Set(), renaming: null};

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
async function tryOn(look) {
  if (!getGKey()) throw {code: "nogkey"};
  if (!S.profile.photo) throw {code: "nophoto"};
  const pieces = (look.itemIds || []).map(id => S.items.find(x => x.id === id)).filter(Boolean)
    .sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category));
  if (!pieces.length) throw {code: "gem", message: "These pieces were removed from your closet."};
  const parts = [{text: "IMAGE 1 — the person:"}, inline(S.profile.photo)];
  pieces.forEach((p, n) => parts.push({text: `IMAGE ${n + 2} — garment: ${p.name} (${CAT_LABEL[p.category] || p.category}${p.color ? ", " + p.color : ""}${p.fit ? ", " + p.fit + " fit" : ""})`}, inline(p.img)));
  parts.push({text: `Virtual try-on. Create one photorealistic photo of the exact same person from IMAGE 1 wearing this complete outfit: ${pieces.map(p => p.name).join(", ")}.
- Keep the person identical: same face, hair, skin tone, body shape, height and proportions. Keep the same pose, camera angle, lighting and background where possible.
- Replace whatever they are currently wearing with ONLY the garments shown in images 2 onwards. Reproduce each garment faithfully: exact colour, pattern, fabric texture, logos, collar, buttons and length.
- Dress them the way a stylist would: layers in a natural order (jacket or quarter zip over the shirt, tie under the collar, belt at the waist). ${look.tip ? `Styling note: ${look.tip}` : ""}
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
  if (e?.code === "nogkey") return "Add your Google AI Studio key in the Me tab to use try-on.";
  if (e?.code === "nophoto") return "Add a photo of yourself in the Me tab first.";
  if (e?.code === "noimg") return `The image model didn't return a picture${e.reason ? ` (${String(e.reason).toLowerCase().replace(/_/g, " ")})` : ""}. Try again, or try a different photo of yourself.`;
  if (e?.status === 401 || e?.status === 403 || (e?.status === 400 && /api key|credential|token|authenticat/i.test(e.message))) return `Google didn't accept that key (${e.message}). Check it in the Me tab.`;
  if (e?.status === 429) return "Google says you've hit your limit. Wait a minute, or check billing on your AI Studio key.";
  if (e?.code === "gem") return `Try-on error: ${e.message}`;
  if (e instanceof TypeError) return "Couldn't reach Google. Check your internet connection.";
  return "Try-on failed. Try again.";
}

const TAG_SCHEMA = {type: "object", additionalProperties: false,
  required: ["name","category","color","pattern","material","fit","formality","style","warmth"],
  properties: {
    name: {type: "string", description: "short specific name, e.g. Cropped olive bomber jacket"},
    category: {type: "string", enum: CATS, description: "pants = jeans, trousers, chinos, joggers; buttonup = any shirt with buttons down the front (dress shirts, oxfords, flannels, overshirts); tshirt = t-shirts, polos, tank tops; shorts; tie; belt; shoes = any footwear; quarterzip = quarter-zip pullovers; outerwear = jackets, coats, blazers, vests; other = anything else (hoodies, sweaters, hats, bags, jewellery)"},
    color: {type: "string", description: "exact main shade(s), e.g. washed charcoal"},
    pattern: {type: "string", description: "solid, or the pattern"},
    material: {type: "string", description: "likely fabric"},
    fit: {type: "string", description: "e.g. oversized, relaxed, slim, cropped, wide-leg"},
    formality: {type: "integer", description: "1 = gym/lounge, 3 = smart casual, 5 = black tie"},
    style: {type: "string", description: "2-4 words"},
    warmth: {type: "string", enum: ["light", "medium", "warm"]}}};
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

/* ================= navigation ================= */
function show(v) {
  document.querySelectorAll(".view").forEach(s => s.classList.toggle("on", s.id === "v-" + v));
  document.querySelectorAll("nav button").forEach(b => b.dataset.v === v ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
  window.scrollTo(0, 0);
}
document.querySelectorAll("nav button").forEach(b => b.addEventListener("click", () => show(b.dataset.v)));

/* ================= closet ================= */
function renderCats() {
  const counts = {}; S.items.forEach(i => counts[i.category] = (counts[i.category] || 0) + 1);
  $("#cats").innerHTML = [["all", `All ${S.items.length}`], ...CATS.filter(c => c !== "other" || counts[c]).map(c => [c, `${CAT_LABEL[c]} ${counts[c] || 0}`])]
    .map(([k, l]) => `<button class="chip" data-c="${k}" aria-pressed="${S.cat === k}">${esc(l)}</button>`).join("");
}
function renderCloset() {
  renderCats();
  const list = S.items.filter(i => S.cat === "all" || i.category === S.cat);
  $("#closet").innerHTML = list.length ? list.map(i =>
    `<button class="item${i.tagging ? " busy" : ""}" data-id="${esc(i.id)}"><img src="${esc(i.img)}" alt="${esc(i.name)}"><span>${esc(i.tagging ? "Tagging…" : i.name)}</span></button>`).join("")
    : `<div class="empty" style="grid-column:1/-1">${S.cat === "all" ? "Your closet is empty." : `No ${esc(CAT_LABEL[S.cat].toLowerCase())} yet.`} Tap <b>+ Add clothes</b> — on iPhone you can shoot straight from the camera.</div>`;
  const n = S.items.length;
  $("#bigCount").textContent = n;
  $("#count").textContent = `${n} piece${n === 1 ? "" : "s"}`;
}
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
  let warned = "";
  for (let n = 0; n < files.length; n++) {
    $("#cstatus").textContent = `Adding ${n + 1} of ${files.length}…`;
    try {
      const img = await shrink(files[n], 520, 0.72);
      const item = {id: newId("i"), img, name: "New piece", category: "other", color: "", added: Date.now(), tagging: true};
      S.items.unshift(item); renderCloset();
      try { const t = await tagItem(img); Object.assign(item, t, {category: normCat(t.category)}); }
      catch (err) { warned = aiError(err); }
      item.tagging = false;
      const {tagging, ...body} = item; await dbPut("items", body);
      renderCloset();
    } catch (err) { $("#cstatus").textContent = err.message || "Couldn't save that photo."; }
  }
  $("#cstatus").textContent = warned ? `Added ${files.length}, but not tagged: ${warned}` : `Added ${files.length} — tap any piece to fix its tags.`;
});

$("#sCat").innerHTML = CATS.map(c => `<option value="${c}">${CAT_LABEL[c]}</option>`).join("");
$("#closet").addEventListener("click", e => {
  const b = e.target.closest("[data-id]"); if (!b) return;
  const i = S.items.find(x => x.id === b.dataset.id); if (!i) return;
  S.editId = i.id; $("#sImg").src = i.img; $("#sName").value = i.name || ""; $("#sCat").value = i.category; $("#sColor").value = i.color || "";
  $("#sDel").textContent = "Delete"; $("#sheet").classList.add("on");
});
const closeSheet = () => { $("#sheet").classList.remove("on"); S.editId = null; };
$("#sCancel").addEventListener("click", closeSheet);
$("#sheet").addEventListener("click", e => { if (e.target.id === "sheet") closeSheet(); });
$("#sSave").addEventListener("click", async () => {
  const i = S.items.find(x => x.id === S.editId); if (!i) return closeSheet();
  Object.assign(i, {name: $("#sName").value.trim() || "Piece", category: $("#sCat").value, color: $("#sColor").value.trim()});
  closeSheet(); renderCloset(); await dbPut("items", i);
});
$("#sDel").addEventListener("click", async () => {
  if ($("#sDel").textContent === "Delete") { $("#sDel").textContent = "Tap again to delete"; return; }
  const id = S.editId; closeSheet();
  S.items = S.items.filter(x => x.id !== id); renderCloset();
  await dbDel("items", id);
});

/* ================= me ================= */
function renderMe() {
  $("#refBox").innerHTML = S.profile.photo ? `<img src="${esc(S.profile.photo)}" alt="Your reference photo">` : `<div class="ph">No photo yet</div>`;
  $("#style").value = S.profile.style || "";
  $("#kstatus").textContent = getKey() ? "Key saved on this phone." : "No key yet.";
  $("#gstatus").textContent = getGKey() ? `Key saved on this phone (${getGModel()}).` : "No key yet.";
}
async function saveProfile() {
  try { await kvSet("profile", {photo: S.profile.photo, style: S.profile.style}); $("#mstatus").textContent = "Saved."; }
  catch (e) { $("#mstatus").textContent = "Couldn't save."; }
}
$("#refIn").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try { S.profile.photo = await shrink(f, 900, 0.78); renderMe(); await saveProfile(); }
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
function lookCard(l, i, animate) {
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
      ${pieces.length ? `<div class="row tryrow"><button class="ghost" data-try="${esc(l.id)}"${busy ? " disabled" : ""}>${busy ? `<span class="spin"></span>Trying it on…` : l.tryon ? "Redo try-on" : `${SPARK}Try it on me`}</button>
      ${l.tryon && !busy ? `<button class="ghost" data-flip="${esc(l.id)}">${showTry ? "Show original" : "Show try-on"}</button>` : ""}</div>` : ""}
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
  const look = S.looks.find(l => l.id === id) || S.saved.find(l => l.id === id);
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
    copies.forEach(l => l.tryon = img);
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
    $("#ostatus").textContent += getGKey() ? " Add a photo of yourself in Me to see these on you." : " Add a Google key in Me to see these on you.";
    return;
  }
  const queue = [...ids];
  const worker = async () => { while (queue.length) { const id = queue.shift(); if (S.looks.some(l => l.id === id) && !S.looks.find(l => l.id === id).tryon) await runTryOn(id); } };
  await Promise.all([worker(), worker()]);
}

/* ================= start ================= */
async function load() {
  const [items, saved, profile] = await Promise.all([dbAll("items"), dbAll("saved"), kvGet("profile")]);
  S.items = items.map(i => ({...i, category: normCat(i.category)})).sort((a, b) => (b.added || 0) - (a.added || 0));
  S.saved = saved.sort((a, b) => (b.saved || 0) - (a.saved || 0));
  if (profile) S.profile = {photo: "", style: "", ...profile};
  renderCloset(); renderMe(); renderSaved(); renderLooks(false);
}
(async () => {
  try { navigator.storage?.persist?.(); } catch (e) {}
  try { await load(); } catch (e) { $("#cstatus").textContent = "This browser can't store your closet."; }
  show(!getKey() || !S.profile.photo ? "me" : S.items.length < 2 ? "closet" : "outfits");
})();
