/* Graph resume: shared core, used by the site (window.GRCORE) and by tools/publish.mjs.
   Turns resume.js into graph edges, decides what visitors may see, and writes RDF
   (JSON-LD and Turtle) with schema.org, SKOS mappings to Wikidata/ESCO, and Weft (weft:) terms. */
(function (root) {
  "use strict";

  const PRED = {
    workedAs:   ["worked as", "held by"],
    worksAs:    ["works as", "held by"],
    at:         ["at", "where"],
    studied:    ["studied", "studied by"],
    built:      ["built", "built by"],
    partOf:     ["part of", "includes"],
    used:       ["used", "used in"],
    trainedIn:  ["trained in", "practised in"],
    inGroup:    ["belongs to", "includes"],
    focusOn:    ["specialises in", "specialism of"],
    speaks:     ["speaks", "spoken by"],
    holds:      ["holds", "held by"],
    received:   ["received", "received by"],
    wrote:      ["wrote", "written by"],
    shows:      ["shows", "shown by"],
    awardedBy:  ["from", "awarded"],
    promotedFrom: ["promoted from", "promoted to"],
    ledTo:      ["led to", "came through"],
    runWith:    ["run with", "co-ran"],
    took:       ["took", "taken by"],
    included:   ["included", "during"]
  };

  const isPlaceholder = (t) => /^replace with/i.test(String(t || "").trim()) || /^add one line/i.test(String(t || "").trim());
  const clean = (arr) => (arr || []).filter((t) => t && !isPlaceholder(t));

  function deriveEdges(nodes) {
    const ids = new Set(nodes.map((n) => n.id));
    const E = [];
    const add = (s, p, o) => { if (ids.has(s) && ids.has(o)) E.push({ id: `${s}__${p}__${o}`, source: s, target: o, pred: p }); };
    for (const n of nodes) {
      switch (n.type) {
        case "Role": add("me", n.end || !n.start ? "workedAs" : "worksAs", n.id); add(n.id, "at", n.org); if (n.promotedFrom) add(n.id, "promotedFrom", n.promotedFrom); if (n.via) add(n.via, "ledTo", n.id); break;
        case "Volunteer": add("me", n.end || !n.start ? "workedAs" : "worksAs", n.id); add(n.id, "at", n.org); break;
        case "Education": add("me", "studied", n.id); add(n.id, "at", n.school); if (n.partner) add(n.id, "runWith", n.partner); break;
        case "Project": add("me", "built", n.id); if (n.partOf) add(n.id, "partOf", n.partOf); break;
        case "Skill": add(n.id, "inGroup", n.group); break;
        case "SkillGroup": add("me", "focusOn", n.id); break;
        case "Language": add("me", "speaks", n.id); break;
        case "Certification": add("me", "holds", n.id); break;
        case "Award": add("me", "received", n.id); if (n.org) add(n.id, "awardedBy", n.org); break;
        case "Publication": add("me", "wrote", n.id); break;
        case "Break": add("me", "took", n.id); (n.includes || []).forEach((x) => add(n.id, "included", x)); break;
      }
      for (const s of n.skills || []) add(n.id, n.type === "Education" ? "trainedIn" : n.type === "Certification" ? "shows" : "used", s);
    }
    return E;
  }

  // What visitors get: no private nodes, and no organisations, schools or skills that only
  // private nodes used.
  const REF_FIELDS = ["org", "school", "skills", "group", "partOf", "promotedFrom", "via", "partner", "includes"];
  const refsOf = (n) => REF_FIELDS.flatMap((f) => [].concat(n[f] ?? []));
  function publicSubset(nodes) {
    const out = new Set(nodes.filter((n) => n.private).map((n) => n.id));
    for (let changed = true; changed; ) {
      changed = false;
      const kept = nodes.filter((n) => !out.has(n.id)), used = new Set(kept.flatMap(refsOf));
      const cand = new Set(nodes.filter((n) => out.has(n.id)).flatMap(refsOf));
      for (const n of kept) if (["Organization", "School", "Skill"].includes(n.type) && cand.has(n.id) && !used.has(n.id)) { out.add(n.id); changed = true; }
    }
    // and of what's kept, only what visitors may see of its results
    return nodes.filter((n) => !out.has(n.id)).map(publicOutcomes);
  }

  const SCHEMA_TYPE = {
    Person: "Person", Role: "OrganizationRole", Volunteer: "OrganizationRole", Organization: "Organization", Education: "EducationalOccupationalCredential",
    School: "CollegeOrUniversity", Project: "CreativeWork", Skill: "DefinedTerm", SkillGroup: "DefinedTermSet",
    Language: "Language", Certification: "EducationalOccupationalCredential", Award: "weft:Award", Publication: "ScholarlyArticle",
    Break: "weft:CareerBreak"
  };

  /* ---------- Results of work (Weft Outcomes, https://w3id.org/weft/outcomes) ----------
     A role, project or other item can list `outcomes`: what the work led to, the person's part
     in it, and who confirms or disputes it. Each outcome:
       { id, text, part: "led" | "contributed" | "supported",
         from: "words from one of the item's highlights" (optional; links the result to it),
         figures (optional), each { value | min | max, unit, qualifier }:
           measure: the level reached; baseline: the level before;
           change: how much it moved, signed (a fall is negative);
           unit: a UN/CEFACT code ("P1" percent, "C62" a number) or "bp", "pp" or "times";
           qualifier: "about", "at least", "at most" or "exactly",
         visibility: "public" | "internal" (published without its figures; give publicText,
           the result without the figure) | "confidential" (never published) (optional; not yet
           decided if left out),
         start, end (optional),
         statedBy: { name, url, type } (or a list, which may include "me") and source: { name, url,
           type } when someone else states it,
         confirmations: [ { standing, stance, given: "YYYY-MM-DD", about: "part" | "result", by } ] }
     `by` (who confirmed) is private: it is never published. Status is never stored; it is
     worked out here the same way as Weft Outcomes' competency questions. */
  const OUTCOMES_NS = "https://w3id.org/weft/outcomes#";
  const PARTS = ["led", "contributed", "supported"];
  const CONFIRMING = ["manager", "client", "assessor", "organisation"];
  const outcomesOf = (n) => (Array.isArray(n?.outcomes) ? n.outcomes : []);
  const WEFT_UNITS = { bp: "wfo:unit-basis-point", pp: "wfo:unit-percentage-point", times: "wfo:unit-times" };
  const QUALIFIERS = { about: "about", "at least": "at-least", "at most": "at-most", exactly: "exactly" };
  const VISIBILITY = ["public", "internal", "confidential"];
  const FIGURES = ["measure", "change", "baseline"];
  // who states an outcome: "me" or { name, url, type }, as a list
  const statersOf = (o) => (o.statedBy == null || (Array.isArray(o.statedBy) && !o.statedBy.length) ? ["me"]
    : Array.isArray(o.statedBy) ? o.statedBy : [o.statedBy]);
  const othersOf = (o) => statersOf(o).filter((p) => p !== "me");
  // the one highlight of an item that contains `from`; null if none or more than one does
  function highlightFor(n, o) {
    if (!o.from) return null;
    const hits = clean(n.highlights).filter((h) => h.includes(o.from));
    return hits.length === 1 ? hits[0] : null;
  }
  // "stated", or "confirmed (claimed)" etc.: in a graph the person keeps, every confirmation is
  // their own report. about: "part" (the person's part, the default) or "result".
  function outcomeStatus(o, about) {
    const ks = (o.confirmations || []).filter((k) => (k.about || "part") === about && k.by !== "me");
    const claimed = (s) => s + " (claimed)";
    if (ks.some((k) => k.stance === "disputes")) return claimed("disputed");
    if (ks.some((k) => k.stance === "confirms" && CONFIRMING.includes(k.standing))) return claimed("confirmed");
    if (ks.some((k) => k.stance === "confirms" && k.standing === "colleague")) return claimed("corroborated");
    return "stated";
  }
  // problems in outcome data, as messages (publishing stops on any)
  function outcomeProblems(nodes) {
    const ids = new Set(nodes.map((n) => n.id)), seen = new Set(), out = [];
    for (const n of nodes) for (const o of outcomesOf(n)) {
      const where = `${n.id} → outcome ${o.id || "(no id)"}`;
      if (!o.id || !/^[A-Za-z0-9_-]+$/.test(o.id)) out.push(`${where}: needs an id of letters, digits, - or _.`);
      else if (ids.has(o.id) || seen.has(o.id)) out.push(`${where}: its id is already used.`);
      seen.add(o.id);
      if (!o.text) out.push(`${where}: needs text (what happened).`);
      if (!PARTS.includes(o.part)) out.push(`${where}: part must be led, contributed or supported.`);
      if (o.from && !highlightFor(n, o)) out.push(`${where}: "${o.from}" must appear in exactly one of the item's highlights.`);
      if (othersOf(o).length && !(o.source && o.source.name)) out.push(`${where}: an outcome someone else states needs a source with a name.`);
      if (othersOf(o).some((p) => !p || !p.name)) out.push(`${where}: each party in statedBy is "me" or has a name.`);
      if (Array.isArray(o.statedBy) && !o.statedBy.length) out.push(`${where}: statedBy is an empty list; leave it out if only you state it.`);
      for (const f of FIGURES) {
        const q = o[f];
        if (q == null) continue;
        const nums = ["value", "min", "max"].filter((k) => q[k] != null);
        if (!nums.length || nums.some((k) => typeof q[k] !== "number" || !isFinite(q[k]))) out.push(`${where}: ${f} needs a number as value, or min and/or max.`);
        if (q.value != null && (q.min != null || q.max != null)) out.push(`${where}: ${f} is a value or a range, not both.`);
        if (q.min != null && q.max != null && q.min > q.max) out.push(`${where}: ${f}'s min is greater than its max.`);
        if (!(WEFT_UNITS[q.unit] || /^[A-Z0-9]{2,3}$/.test(q.unit || ""))) out.push(`${where}: ${f} needs a unit: a UN/CEFACT code such as "P1" (percent), or "bp", "pp" or "times".`);
        if (q.qualifier != null && !QUALIFIERS[q.qualifier]) out.push(`${where}: ${f}'s qualifier must be about, at least, at most or exactly.`);
        if (q.qualifier && q.qualifier !== "about" && q.value == null) out.push(`${where}: ${f}: at least, at most and exactly go with a single value, not a range.`);
        if (f === "change" && q.unit === "times" && nums.some((k) => q[k] <= 0)) out.push(`${where}: a change in times is after divided by before, so it is above zero.`);
        if (f !== "change" && (q.unit === "pp" || q.unit === "times")) out.push(`${where}: "${q.unit}" is for a change; a level or baseline that is a rate is in percent ("P1").`);
      }
      if (o.visibility != null && !VISIBILITY.includes(o.visibility)) out.push(`${where}: visibility must be public, internal or confidential.`);
      if (o.visibility === "internal" && /\d/.test(o.text || "") && !o.publicText) out.push(`${where}: an internal outcome is published without its figure; give publicText, the result without it.`);
      if (o.publicText && /\d/.test(o.publicText)) out.push(`${where}: publicText should leave the figure out.`);
      // a result kept back is pointless if its figure still sits in a highlight that is published
      // and sent to the model
      const hl = highlightFor(n, o);
      if ((o.visibility === "internal" || o.visibility === "confidential") && hl && /\d/.test(hl))
        out.push(`${where}: it is ${o.visibility}, but its highlight ("${hl.slice(0, 60)}…") still gives figures. Take the figure out of the highlight (and update "from"), or mark the result public.`);
      for (const k of o.confirmations || []) {
        if (!["manager", "client", "assessor", "organisation", "colleague"].includes(k.standing)) out.push(`${where}: a confirmation's standing must be manager, client, assessor, organisation or colleague.`);
        if (!["confirms", "disputes"].includes(k.stance)) out.push(`${where}: a confirmation's stance must be confirms or disputes.`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(k.given || "")) out.push(`${where}: a confirmation needs the date it was given (YYYY-MM-DD).`);
        if (!k.by) out.push(`${where}: a confirmation needs \`by\` (who; kept private).`);
        if (k.by === "me") out.push(`${where}: a confirmation of your own work never counts; remove it.`);
      }
    }
    return out;
  }
  // what others may see of one outcome, or null: never who confirmed, nothing confidential, and
  // an internal outcome without its figures
  function publicOutcome(o) {
    if (o.visibility === "confidential") return null;
    // a confirmation of one's own work never counts, so it goes before `by` is dropped
    const p = { ...o, confirmations: (o.confirmations || []).filter((k) => k.by !== "me").map(({ by, ...k }) => k) };
    if (o.visibility === "internal") { for (const f of FIGURES) delete p[f]; delete p.from; p.text = o.publicText || o.text; }
    delete p.publicText;
    return p;
  }
  // what visitors (and employers, in tailored CVs) may see of an item's outcomes
  const publicOutcomes = (n) => {
    if (!outcomesOf(n).length) return n;
    const outs = outcomesOf(n).map(publicOutcome).filter(Boolean);
    const c = { ...n, outcomes: outs };
    if (!outs.length) delete c.outcomes;
    return c;
  };

  // version of the shared code; must match release.json (checked when publishing)
  const VERSION = "1.17.0";
  // where released versions are announced (copies of the code check this for updates)
  const UPSTREAM = "https://rishirajani.github.io/Graph-Resume/";
  // relations come from Weft, an open vocabulary with permanent IRIs (https://w3id.org/weft)
  const WEFT_NS = "https://w3id.org/weft#";
  const WEFT_DOCS = "https://rishirajani.github.io/weft/";
  const PREFIXES = {
    schema: "https://schema.org/",
    skos: "http://www.w3.org/2004/02/skos/core#",
    wd: "http://www.wikidata.org/entity/",
    esco: "http://data.europa.eu/esco/skill/"
  };

  // "wd:Q28865" / "esco:<uuid>" in resume.js → full IRIs
  const expand = (x) => String(x).replace(/^wd:/, PREFIXES.wd).replace(/^esco:/, PREFIXES.esco);
  // where a person can look a match up
  const matchLink = (x) => {
    const iri = expand(x);
    if (iri.startsWith(PREFIXES.wd)) return { label: "Wikidata", url: "https://www.wikidata.org/wiki/" + iri.slice(PREFIXES.wd.length) };
    if (iri.startsWith(PREFIXES.esco)) return { label: "ESCO", url: "https://esco.ec.europa.eu/en/classification/skill?uri=" + encodeURIComponent(iri) };
    return { label: "Link", url: iri };
  };

  // the outcomes of one item as JSON-LD objects (with the private confirmers only if asked)
  function outcomeObjects(n, withPrivate) {
    const qv = (q) => {
      if (!q) return undefined;
      const o = { "@type": "QuantitativeValue", unitCode: WEFT_UNITS[q.unit] ? { "@id": WEFT_UNITS[q.unit] } : q.unit };
      if (q.value != null) o.value = q.value;
      if (q.min != null) o.minValue = q.min;
      if (q.max != null) o.maxValue = q.max;
      if (QUALIFIERS[q.qualifier]) o["wfo:qualifier"] = { "@id": "wfo:qualifier-" + QUALIFIERS[q.qualifier] };
      return o;
    };
    const ref = (id) => ({ "@id": id });
    const party = (id, p) => ({ "@id": id, "@type": p.type || "Organization", name: p.name, ...(p.url ? { url: p.url } : {}) });
    // without the private copy's details, only what others may see: never anything confidential,
    // and internal results without their figures
    return outcomesOf(withPrivate ? n : publicOutcomes(n)).flatMap((o) => {
      const id = "cv:" + o.id, part = id + "-part", objs = [];
      const out = { "@id": id, "@type": "wfo:Outcome", description: o.text };
      const hl = highlightFor(n, o); if (hl) out["wfo:fromHighlight"] = hl;
      if (o.measure) out["wfo:measure"] = qv(o.measure);
      if (o.change) out["wfo:change"] = qv(o.change);
      if (o.baseline) out["wfo:baseline"] = qv(o.baseline);
      if (VISIBILITY.includes(o.visibility)) out["wfo:visibility"] = ref("wfo:visibility-" + o.visibility);
      if (o.start) out.startDate = o.start;
      if (o.end) out.endDate = o.end;
      const others = othersOf(o);
      out["wfo:statedBy"] = statersOf(o).map((p) => (p === "me" ? ref("cv:me")
        : ref(id + "-author" + (others.length > 1 ? others.indexOf(p) + 1 : ""))));
      others.forEach((p, i) => objs.push(party(id + "-author" + (others.length > 1 ? i + 1 : ""), p)));
      if (o.source) { out["wfo:publishedIn"] = ref(id + "-source"); objs.push(party(id + "-source", { type: "WebPage", ...o.source })); }
      objs.unshift(out);
      objs.push({ "@id": part, "@type": "wfo:Contribution", "wfo:towards": ref(id), "wfo:by": ref("cv:me"),
        "wfo:as": ref("wfo:role-" + o.part), "wfo:through": ref("cv:" + n.id), "wfo:statedBy": ref("cv:me") });
      (o.confirmations || []).forEach((k, i) => {
        const kid = `${id}-k${i + 1}`;
        const c = { "@id": kid, "@type": "wfo:Confirmation", "wfo:about": ref(k.about === "result" ? id : part),
          "wfo:standing": ref("wfo:standing-" + k.standing), "wfo:stance": ref("wfo:stance-" + k.stance), "wfo:statedBy": ref("cv:me"),
          "prov:generatedAtTime": { "@value": k.given + "T00:00:00Z", "@type": "xsd:dateTime" } };
        if (withPrivate && k.by) {
          c["wfo:confirmedBy"] = ref(k.by === "me" ? "cv:me" : kid + "-by");
          if (k.by !== "me") objs.push({ "@id": kid + "-by", "@type": k.standing === "organisation" ? "Organization" : "Person" });
        }
        objs.push(c);
      });
      return objs;
    });
  }

  // base: the site's address ending in "#", e.g. https://example.org/cv/#
  // withPrivate: include who confirmed outcomes (only for checks, never for the site)
  function toJsonLd(nodes, edges, base, withPrivate) {
    const graph = nodes.map((n) => {
      const o = { "@id": "cv:" + n.id, "@type": SCHEMA_TYPE[n.type] || "Thing", name: n.label || n.name, "weft:kind": n.type };
      const summary = n.summary || n.description;
      if (summary && !isPlaceholder(summary)) o.description = summary;
      if (n.headline) o.disambiguatingDescription = n.headline;
      if (n.email) o.email = n.email;
      // a published photo (only when it's switched on: publishing adds person.photo)
      if (n.type === "Person" && n.photo?.file) o.image = { "@id": String(base).replace(/#.*$/, "").replace(/[^/]*$/, "") + n.photo.file };
      if (n.start) o.startDate = n.start;
      if (n.end) o.endDate = n.end;
      if (n.location) o["weft:location"] = n.location;
      if (n.status) o.creativeWorkStatus = n.status;
      if (n.level) o["weft:proficiency"] = n.level;
      if (n.url) o.url = n.url;
      const hls = clean(n.highlights);
      if (hls.length) o["weft:highlight"] = hls;
      // the same concept in shared vocabularies (Wikidata, ESCO)
      if ((n.exactMatch || []).length) o["skos:exactMatch"] = n.exactMatch.map((x) => ({ "@id": expand(x) }));
      if ((n.closeMatch || []).length) o["skos:closeMatch"] = n.closeMatch.map((x) => ({ "@id": expand(x) }));
      for (const e of edges.filter((e) => e.source === n.id)) {
        const k = "weft:" + e.pred;
        (o[k] = o[k] || []).push({ "@id": "cv:" + e.target });
      }
      return o;
    });
    const results = nodes.flatMap((n) => outcomeObjects(n, withPrivate));
    // a graph with outcomes names its person, as Weft Outcomes asks
    if (results.length) graph.push({ "@id": "cv:profile", "@type": "ProfilePage", mainEntity: { "@id": "cv:me" } }, ...results);
    return {
      "@context": { "@vocab": PREFIXES.schema, cv: base, weft: WEFT_NS, skos: PREFIXES.skos,
        ...(results.length ? { wfo: OUTCOMES_NS, prov: "http://www.w3.org/ns/prov#", xsd: "http://www.w3.org/2001/XMLSchema#" } : {}) },
      "@graph": graph
    };
  }

  function toTurtle(doc) {
    const lit = (s) => `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r")}"`;
    const ctx = doc["@context"];
    const prefixed = { ...PREFIXES, weft: ctx.weft, cv: ctx.cv, ...(ctx.wfo ? { wfo: ctx.wfo, prov: ctx.prov, xsd: ctx.xsd } : {}) };
    const iri = (x) => {
      if (/^(cv|weft|skos|schema|wfo|prov|xsd):/.test(x)) return x;
      for (const [p, ns] of Object.entries(PREFIXES)) if (x.startsWith(ns) && /^[A-Za-z0-9_-]+$/.test(x.slice(ns.length))) return `${p}:${x.slice(ns.length)}`;
      return `<${x}>`;
    };
    const term = (k) => (/^(weft|skos|wfo|prov):/.test(k) ? k : `schema:${k}`);
    const typ = (t) => (/^(weft|wfo):/.test(t) ? t : `schema:${t}`);
    const lines = [...Object.entries(prefixed).map(([p, ns]) => `@prefix ${p}: <${ns}> .`), ""];
    // a value: a link, a typed or plain literal, a number, or a nested node (written as [ … ])
    const val = (x) => {
      if (x && typeof x === "object" && x["@id"]) return iri(x["@id"]);
      if (x && typeof x === "object" && "@value" in x) return `${lit(x["@value"])}^^${x["@type"]}`;
      if (x && typeof x === "object") return `[ ${props(x).join(" ; ")} ]`;
      if (typeof x === "number") return Number.isInteger(x) ? String(x) : String(x).includes("e") ? lit(x) + "^^xsd:double" : String(x);
      return lit(x);
    };
    const props = (o) => {
      const po = o["@type"] ? [`a ${typ(o["@type"])}`] : [];
      for (const [k, v] of Object.entries(o)) {
        if (k.startsWith("@")) continue;
        po.push(`${term(k)} ${(Array.isArray(v) ? v : [v]).map(val).join(", ")}`);
      }
      return po;
    };
    for (const o of doc["@graph"]) lines.push(`${o["@id"]} ${props(o).join(" ;\n    ")} .`, "");
    return lines.join("\n");
  }

  // everything the RDF needs, from the raw resume data
  function graphOf(R) {
    const me = Object.assign({ id: "me", type: "Person", label: R.person.name }, R.person);
    return [me, ...R.nodes];
  }

  root.GRCORE = { VERSION, UPSTREAM, WEFT_NS, WEFT_DOCS, expand, matchLink, PRED, SCHEMA_TYPE, PREFIXES, isPlaceholder, clean, deriveEdges, REF_FIELDS, refsOf, publicSubset, toJsonLd, toTurtle, graphOf,
    OUTCOMES_NS, outcomesOf, highlightFor, outcomeStatus, outcomeProblems, publicOutcome, publicOutcomes, statersOf, othersOf };
})(typeof window !== "undefined" ? window : globalThis);
