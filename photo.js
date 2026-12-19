/* Your photo: where it's kept, how it's shown, and the editor in the studio.

   Kept in your private repository, never in resume.js:
     photo/original.jpg  what you chose, made smaller (at most 2400 px) and without its metadata
                         (camera, date, place), so every edit starts again from it
     photo/photo.jpg     the edited square, 800 × 800
     photo/edit.json     the edit (crop, rotation, light and colour, shape), so you can change it later
   Publishing copies photo.jpg to the site only when "Your photo" is on in Customize → Features.
   CVs show it per CV: on by default for jobs in Germany, Austria and Switzerland.
   Without a connected private repository, the photo is kept in this browser only. */
(function () {
  const OWNER = "gr.photo", LOCAL = "gr.photoLocal";
  const SHAPES = { circle: "50%", rounded: "16%", square: "0" };
  const SHAPE_NAMES = { circle: "Circle", rounded: "Rounded", square: "Square" };
  const OUT = 800, ORIGINAL_MAX = 2400, LOCAL_MAX = 1400;
  const DEFAULT_EDIT = { v: 1, zoom: 1, panX: 0, panY: 0, rotate: 0, straighten: 0, brightness: 1, contrast: 1, saturation: 1, bw: false, shape: "circle" };
  // where a photo on a CV is usual
  const PHOTO_COUNTRIES = ["DE", "AT", "CH", "LI"];

  const get = (k) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };
  const set = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
  const del = (k) => { try { localStorage.removeItem(k); } catch {} };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------------- GitHub ---------------- */
  const gh = () => get("gr.gh") || {};
  const configured = () => !!(gh().repo && gh().token);
  const api = (p) => `https://api.github.com/repos/${gh().repo}/${p}`;
  const headers = (accept = "application/vnd.github+json") => ({ Authorization: `Bearer ${gh().token}`, Accept: accept, "X-GitHub-Api-Version": "2022-11-28" });
  async function ghJson(p, opts = {}) {
    const r = await fetch(api(p), { cache: "no-store", ...opts, headers: { ...headers(), ...(opts.body ? { "Content-Type": "application/json" } : {}) } });
    if (r.status === 404 && !opts.method) return null;
    if (r.status === 401) throw new Error("GitHub didn't accept the token.");
    if (r.status === 403 || (r.status === 404 && opts.method)) throw new Error("The token can read but not save. Give it Contents: Read and write on your private repository.");
    if (!r.ok) throw new Error(`GitHub answered ${r.status}.`);
    return r.json();
  }
  async function ghRaw(path) {
    const r = await fetch(api("contents/" + path), { cache: "no-store", headers: headers("application/vnd.github.raw+json") });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(r.status === 401 ? "GitHub didn't accept the token." : `Couldn't read ${path} (GitHub answered ${r.status}).`);
    return r.blob();
  }
  // several files (or deletions, as null) in one commit, so publishing runs once
  async function commit(files, message) {
    const repo = await ghJson("");
    const branch = repo.default_branch || "main";
    const ref = await ghJson(`git/ref/heads/${branch}`);
    const head = await ghJson(`git/commits/${ref.object.sha}`);
    const tree = [];
    for (const [path, b64] of Object.entries(files)) {
      if (b64 == null) { tree.push({ path, mode: "100644", type: "blob", sha: null }); continue; }
      const blob = await ghJson("git/blobs", { method: "POST", body: JSON.stringify({ content: b64, encoding: "base64" }) });
      tree.push({ path, mode: "100644", type: "blob", sha: blob.sha });
    }
    const t = await ghJson("git/trees", { method: "POST", body: JSON.stringify({ base_tree: head.tree.sha, tree }) });
    const c = await ghJson("git/commits", { method: "POST", body: JSON.stringify({ message, tree: t.sha, parents: [ref.object.sha] }) });
    const r = await fetch(api(`git/refs/heads/${branch}`), { method: "PATCH", headers: { ...headers(), "Content-Type": "application/json" }, body: JSON.stringify({ sha: c.sha }) });
    if (r.status === 422) throw new Error("Your private repository changed in the meantime. Try saving again.");
    if (!r.ok) throw new Error(`GitHub answered ${r.status} when saving.`);
  }

  /* ---------------- data ---------------- */
  const toDataUrl = (blob) => new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result); f.onerror = () => rej(f.error); f.readAsDataURL(blob); });
  const b64Of = (dataUrl) => dataUrl.slice(dataUrl.indexOf(",") + 1);
  const textB64 = (t) => btoa(unescape(encodeURIComponent(t)));
  const loadImage = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("This picture couldn't be opened. Try a JPEG or PNG.")); i.src = src; });
  const canvasBlob = (c, type = "image/jpeg", q = 0.9) => new Promise((res) => c.toBlob(res, type, q));

  // the photo this browser can use: your private repository's (cached here), else one kept only here
  function current() {
    const o = get(OWNER); if (o?.dataUrl) return { ...o, where: "repo" };
    const l = get(LOCAL); if (l?.dataUrl) return { ...l, where: "local" };
    return null;
  }
  // refresh the cached copy from your private repository; resolves to current()
  let refreshing;
  function refresh() {
    if (!configured()) return Promise.resolve(current());
    return (refreshing ||= (async () => {
      try {
        const meta = await ghJson("contents/photo/photo.jpg");
        if (!meta) { del(OWNER); return current(); }
        const cached = get(OWNER);
        if (cached?.sha === meta.sha) return current();
        const [img, editBlob] = await Promise.all([ghRaw("photo/photo.jpg"), ghRaw("photo/edit.json")]);
        const edit = editBlob ? Object.assign({}, DEFAULT_EDIT, JSON.parse(await editBlob.text())) : { ...DEFAULT_EDIT };
        set(OWNER, { sha: meta.sha, dataUrl: await toDataUrl(img), edit });
      } catch (e) { console.warn("Photo:", e.message); }
      return current();
    })().finally(() => (refreshing = null)));
  }
  const shapeOf = (p) => (SHAPES[p?.edit?.shape] ? p.edit.shape : "circle");

  // the photo for the public site: the published file, or (on your own devices) your cached photo when
  // "Your photo" is on in Customize, so you see what visitors will see after publishing
  function forSite(R, ui) {
    if (R?.person?.photo?.file) return { url: R.person.photo.file, shape: SHAPES[R.person.photo.shape] ? R.person.photo.shape : "circle" };
    const o = get(OWNER);
    if (ui?.features?.photo && o?.dataUrl) return { url: o.dataUrl, shape: shapeOf(o) };
    return null;
  }
  // should this CV carry the photo? Your choice for this CV, else where the job is
  const defaultForCountry = (code) => PHOTO_COUNTRIES.includes(String(code || "").toUpperCase());

  // the photo cut to its shape, transparent outside, for Word (which can't round a picture)
  async function shapedPng(p, size = 600) {
    const img = await loadImage(p.dataUrl);
    const c = document.createElement("canvas"); c.width = c.height = size;
    const g = c.getContext("2d");
    const shape = shapeOf(p), r = shape === "circle" ? size / 2 : shape === "rounded" ? size * 0.16 : 0;
    g.beginPath();
    if (g.roundRect) g.roundRect(0, 0, size, size, r); else g.rect(0, 0, size, size);
    g.clip(); g.drawImage(img, 0, 0, size, size);
    const blob = await canvasBlob(c, "image/png");
    return new Uint8Array(await blob.arrayBuffer());
  }

  /* ---------------- drawing an edit ---------------- */
  // the same light and colour as the CSS filter the editor previews with (Filter Effects spec)
  function adjust(g, size, e) {
    const b = e.brightness, k = e.contrast, s = e.bw ? 0 : e.saturation;
    if (b === 1 && k === 1 && s === 1) return;
    const d = g.getImageData(0, 0, size, size), px = d.data;
    const m = [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s,
               0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s,
               0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s];
    for (let i = 0; i < px.length; i += 4) {
      let r = px[i] / 255 * b, gr = px[i + 1] / 255 * b, bl = px[i + 2] / 255 * b;
      r = (r - 0.5) * k + 0.5; gr = (gr - 0.5) * k + 0.5; bl = (bl - 0.5) * k + 0.5;
      const R = m[0] * r + m[1] * gr + m[2] * bl, G = m[3] * r + m[4] * gr + m[5] * bl, B = m[6] * r + m[7] * gr + m[8] * bl;
      px[i] = Math.max(0, Math.min(255, R * 255)); px[i + 1] = Math.max(0, Math.min(255, G * 255)); px[i + 2] = Math.max(0, Math.min(255, B * 255));
    }
    g.putImageData(d, 0, 0);
  }
  const filterCss = (e) => `brightness(${e.brightness}) contrast(${e.contrast}) saturate(${e.bw ? 0 : e.saturation})`;
  // how far the picture may move before an edge shows (approximate when straightened)
  function panLimits(img, e) {
    const turned = e.rotate % 2 !== 0, w = turned ? img.naturalHeight : img.naturalWidth, h = turned ? img.naturalWidth : img.naturalHeight;
    const min = Math.min(w, h);
    return { x: Math.max(0, (e.zoom * (w / min) - 1) / 2), y: Math.max(0, (e.zoom * (h / min) - 1) / 2) };
  }
  function draw(g, size, img, e, withAdjust) {
    const theta = (e.straighten * Math.PI) / 180;
    const cover = Math.abs(Math.cos(theta)) + Math.abs(Math.sin(theta));
    const k = (size / Math.min(img.naturalWidth, img.naturalHeight)) * cover * e.zoom;
    g.save();
    g.fillStyle = "#fff"; g.fillRect(0, 0, size, size);
    g.translate(size / 2 + e.panX * size, size / 2 + e.panY * size);
    g.rotate((e.rotate * Math.PI) / 2 + theta);
    g.scale(k, k);
    g.imageSmoothingQuality = "high";
    g.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    g.restore();
    if (withAdjust) adjust(g, size, e);
  }

  /* ---------------- the editor ---------------- */
  // opts: { connected, name, modal(title, html), toast(msg), onSaved() }
  async function open(opts) {
    const have = current();
    const inRepo = opts.connected && configured();
    opts.modal(have ? "Edit your photo" : "Add your photo", `
      <div class="ph-editor">
        <div class="ph-left">
          <div class="ph-stage" data-shape="circle"><canvas width="600" height="600" aria-label="Your photo, drag to move it"></canvas><p class="ph-empty">Choose a photo to start.</p></div>
          <div class="row ph-files">
            <label class="btn ghost small ph-pick">Choose a photo…<input type="file" accept="image/*" hidden></label>
            <button class="btn ghost small" type="button" data-ph="left" aria-label="Turn left">⟲</button>
            <button class="btn ghost small" type="button" data-ph="right" aria-label="Turn right">⟳</button>
            <button class="btn ghost small" type="button" data-ph="reset">Reset</button>
          </div>
          <p class="help">Drag the photo to move it; scroll or use Zoom to resize. Camera, date and location details are removed when it's saved.</p>
        </div>
        <div class="ph-right">
          ${[["zoom", "Zoom", 1, 4, 0.01], ["straighten", "Straighten", -15, 15, 0.1], ["brightness", "Brightness", 0.5, 1.5, 0.01],
             ["contrast", "Contrast", 0.5, 1.5, 0.01], ["saturation", "Colour", 0, 2, 0.01]].map(([k, label, min, max, step]) =>
            `<label class="ph-slider"><span>${label}</span><input type="range" data-edit="${k}" min="${min}" max="${max}" step="${step}"></label>`).join("")}
          <label class="check"><input type="checkbox" data-edit="bw"> Black and white</label>
          <fieldset class="ph-shapes"><legend>Shape</legend>${Object.entries(SHAPE_NAMES).map(([k, v]) =>
            `<label class="check"><input type="radio" name="ph-shape" value="${k}"> ${v}</label>`).join("")}</fieldset>
          <p class="help">${inRepo ? "Saved to <code>photo/</code> in your private repository. It appears on your public site only when <b>Your photo</b> is on in Customize → Features; CVs ask per CV."
            : "Your private repository isn't connected, so the photo is kept in this browser only: CVs made here can use it, but it can't go on your public site. Connect it under <b>Private master on GitHub</b> above."}</p>
          <p class="help ph-status" role="status"></p>
          <div class="row end">
            ${have ? '<button class="btn ghost small" type="button" data-ph="remove">Remove photo</button>' : ""}
            <button class="btn ink" type="button" data-ph="save" disabled>Save photo</button>
          </div>
        </div>
      </div>`);
    const root = document.querySelector("#modal-body .ph-editor");
    document.getElementById("modal")?.classList.add("wide");
    const $ = (s) => root.querySelector(s), $$ = (s) => [...root.querySelectorAll(s)];
    const canvas = $("canvas"), g = canvas.getContext("2d"), stage = $(".ph-stage");
    const status = (t, err) => { $(".ph-status").textContent = t; $(".ph-status").classList.toggle("err", !!err); };
    let img = null, source = null, fresh = false, edit = Object.assign({}, DEFAULT_EDIT, have?.edit || {});

    const sync = () => {
      $$("[data-edit]").forEach((el) => { if (el.type === "checkbox") el.checked = !!edit[el.dataset.edit]; else el.value = edit[el.dataset.edit]; });
      $$('[name="ph-shape"]').forEach((r) => (r.checked = r.value === edit.shape));
      stage.dataset.shape = edit.shape;
      canvas.style.filter = filterCss(edit);
      $("[data-ph=save]").disabled = !img;
      $(".ph-empty").hidden = !!img;
      if (img) { const L = panLimits(img, edit); edit.panX = Math.max(-L.x, Math.min(L.x, edit.panX)); edit.panY = Math.max(-L.y, Math.min(L.y, edit.panY)); draw(g, canvas.width, img, edit, false); }
      else { g.fillStyle = "#eef1f5"; g.fillRect(0, 0, canvas.width, canvas.height); }
    };
    sync();

    // start from the original you chose before, so edits never pile up on each other
    if (have) {
      status("Opening your photo…");
      try {
        let src = have.original;
        if (!src && have.where === "repo") { const b = await ghRaw("photo/original.jpg"); if (b) src = await toDataUrl(b); }
        source = src || have.dataUrl;
        if (!src) { edit = { ...DEFAULT_EDIT, shape: edit.shape }; status("The original wasn't found, so this starts from the edited photo."); } else status("");
        img = await loadImage(source); sync();
      } catch (e) { status(e.message, true); }
    }

    $("input[type=file]").addEventListener("change", async (ev) => {
      const f = ev.target.files?.[0]; if (!f) return;
      status("Opening…");
      try {
        const url = URL.createObjectURL(f);
        const raw = await loadImage(url); URL.revokeObjectURL(url);
        // smaller, and redrawn, which drops the metadata (camera, date, GPS location)
        const max = inRepo ? ORIGINAL_MAX : LOCAL_MAX, k = Math.min(1, max / Math.max(raw.naturalWidth, raw.naturalHeight));
        const c = document.createElement("canvas"); c.width = Math.round(raw.naturalWidth * k); c.height = Math.round(raw.naturalHeight * k);
        c.getContext("2d").drawImage(raw, 0, 0, c.width, c.height);
        source = await toDataUrl(await canvasBlob(c, "image/jpeg", 0.92));
        img = await loadImage(source); fresh = true;
        edit = { ...DEFAULT_EDIT, shape: edit.shape };
        status(""); sync();
      } catch (e) { status(e.message + (/heic|heif/i.test(f.name) ? " iPhone photos in HEIC: open this page in Safari, or export the photo as JPEG." : ""), true); }
    });
    $$("[data-edit]").forEach((el) => el.addEventListener("input", () => { edit[el.dataset.edit] = el.type === "checkbox" ? el.checked : +el.value; sync(); }));
    $$('[name="ph-shape"]').forEach((r) => r.addEventListener("change", () => { edit.shape = r.value; sync(); }));
    root.addEventListener("click", async (ev) => {
      const b = ev.target.closest("[data-ph]"); if (!b) return;
      const a = b.dataset.ph;
      if (a === "left" || a === "right") { edit.rotate = (edit.rotate + (a === "left" ? 3 : 1)) % 4; edit.panX = edit.panY = 0; sync(); }
      if (a === "reset") { edit = { ...DEFAULT_EDIT, shape: edit.shape }; sync(); }
      if (a === "save") await save();
      if (a === "remove") await remove(b);
    });
    // drag to move, wheel to zoom
    let drag = null;
    canvas.addEventListener("pointerdown", (e) => { if (!img) return; drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const w = canvas.getBoundingClientRect().width;
      edit.panX += (e.clientX - drag.x) / w; edit.panY += (e.clientY - drag.y) / w; drag = { x: e.clientX, y: e.clientY }; sync();
    });
    ["pointerup", "pointercancel"].forEach((t) => canvas.addEventListener(t, () => (drag = null)));
    canvas.addEventListener("wheel", (e) => { if (!img) return; e.preventDefault(); edit.zoom = Math.max(1, Math.min(4, edit.zoom * (e.deltaY < 0 ? 1.06 : 1 / 1.06))); sync(); }, { passive: false });

    async function save() {
      const btn = $("[data-ph=save]"); btn.disabled = true;
      status("Saving…");
      try {
        const out = document.createElement("canvas"); out.width = out.height = OUT;
        draw(out.getContext("2d"), OUT, img, edit, true);
        const dataUrl = await toDataUrl(await canvasBlob(out, "image/jpeg", 0.9));
        const record = { ...edit, updated: new Date().toISOString() };
        if (inRepo) {
          const files = { "photo/photo.jpg": b64Of(dataUrl), "photo/edit.json": textB64(JSON.stringify(record, null, 2) + "\n") };
          if (fresh || have?.where !== "repo") files["photo/original.jpg"] = b64Of(source);
          await commit(files, "Photo: update");
          set(OWNER, { sha: null, dataUrl, edit: record });
          refresh();
        } else if (!set(LOCAL, { dataUrl, original: source, edit: record })) {
          throw new Error("This browser has no room left to keep the photo. Connect your private repository instead.");
        }
        status("Saved."); opts.toast?.(inRepo ? "Photo saved to your private repository" : "Photo saved in this browser");
        opts.onSaved?.(); document.getElementById("modal").hidden = true;
      } catch (e) { status(e.message, true); btn.disabled = false; }
    }
    async function remove(b) {
      if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "Click again to remove it"; return; }
      status("Removing…");
      try {
        if (have.where === "repo") {
          // only files that are there: deleting a missing one makes GitHub refuse the whole commit
          const paths = ["photo/photo.jpg", "photo/edit.json", "photo/original.jpg"];
          const there = (await Promise.all(paths.map((p) => ghJson("contents/" + p)))).map((m, i) => (m ? paths[i] : null)).filter(Boolean);
          if (there.length) await commit(Object.fromEntries(there.map((p) => [p, null])), "Photo: remove");
        }
        del(OWNER); del(LOCAL);
        opts.toast?.("Photo removed"); opts.onSaved?.(); document.getElementById("modal").hidden = true;
      } catch (e) { status(e.message, true); }
    }
  }

  window.GRPHOTO = { SHAPES, PHOTO_COUNTRIES, current, refresh, forSite, defaultForCountry, shapedPng, filterCss, open };
})();
