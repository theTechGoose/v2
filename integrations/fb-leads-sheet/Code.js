// deno-lint-ignore-file
/**
 * REQ-1279 — Raphael, 2026-12-14, on the Google Sheet Meta writes the Facebook lead form's leads
 * to ("DocuMonster FB Leads"): "when a row goes on tere it goes to the quickbase crm".
 *
 * Google Apps Script, bound to that sheet. Every minute it reads the sheet's tabs (Meta keeps one
 * tab per lead form) and a row it has not carried yet becomes a row of the CRM's Quickbase Leads
 * table: tier Lead, stage New, no owner, the answers in Research Notes, and a Lead Source that
 * names the form, the campaign and the ad. A row is carried once:
 *
 *  - the Leads row's key is the CRM's own name-based key of the Meta lead id and the phone
 *    (ppwk-crm scripts/import-leads.ts leadKey), so a lead somebody already put in by hand is
 *    found, not doubled;
 *  - a person the CRM already has by phone — a lead or a customer — gets no second row: the
 *    request is written at the top of that record's Research Notes;
 *  - Meta's own test leads (dummy data) are passed over;
 *  - what was carried is remembered in the script's properties (`s:<lead id>`, the outcome only —
 *    no name, phone or email), so a quiet minute makes no call to Quickbase at all.
 *
 * Quickbase's tables and fields are found by NAME once a day, never by a pinned number: a field
 * the CRM renames stops the pass with that name instead of writing into the wrong column. A pass
 * that fails marks nothing — the next minute tries again — and mails the script's owner, at most
 * once an hour.
 *
 * The Quickbase token is kept in the USER properties of whoever turned the sync on — the store
 * only that Google account can read — never in the script's properties, which every editor of
 * the sheet can open. (The sheet has an owner other than the person running this.) The minute's
 * trigger runs as that same account, so it finds the token; anybody else pressing "Sync now"
 * gets "off". It is never logged or mailed.
 *
 * REQ-1280 — Raphael, 2026-12-14: "when we get a new lead can you have quickbase draft an email
 * saying 'hey we received a lead'". The moment a lead is put in Quickbase — a new row, or a
 * request added to a record the CRM already had — the team is mailed "Hey, we received a lead"
 * with who it is, how to reach them, what they answered and the Quickbase record: once per lead,
 * to the inboxes the site's own "new request" email goes to (`ALERT_TO` below; a script property
 * of that name replaces the list). The mail is sent here and not by Quickbase's own notifier
 * because this is where the whole event is known: a "record added" rule in Quickbase says
 * nothing for a person the CRM already has (no row is added — the request goes onto their
 * record, in Leads or in Customers), and covering that would take more rules on two tables, set
 * by hand in Quickbase's settings, where no test reaches them. A mail that cannot be sent is
 * owed (`m:<lead id>`) and goes out on the next pass; the lead itself is in Quickbase either way.
 *
 * No imports: Apps Script has none. Everything the logic reaches outside itself is handed to it
 * (`env`), so jest/unit/fb-leads-sheet.test.ts runs this very file on fakes.
 *
 * @OnlyCurrentDoc
 */
var FB_LEADS = (function () {
  "use strict";

  var REALM = "paperworkmonster.quickbase.com";
  /** the CRM's Customers app: Customers, Tiers, Calls, Tasks, Correspondence, Leads */
  var APP_ID = "bwdh276k7";
  var API = "https://api.quickbase.com/v1";
  /** what the CRM's key says the lead came from; with the Meta lead id and the phone it is the row */
  var KEY_SOURCE = "facebook-instant-form";
  /** RFC 4122's URL namespace: the one the CRM's leadKey uses */
  var NAMESPACE = "6ba7b811-9dad-11d1-80b4-00c04fd430c8";
  var SCHEMA_TTL_MS = 24 * 60 * 60 * 1000;
  var ALERT_EVERY_MS = 60 * 60 * 1000;
  /** a minute's pass carries this many at most; the rest wait for the next */
  var MAX_PER_PASS = 40;

  /** REQ-1280 — who is told: the site's team inboxes (backend …/team-inbox DEFAULT_TEAM_INBOX; a test holds the two equal) */
  var ALERT_TO = "hp@hans.work, rafac@monsterrg.com, amcgill@monsterrg.com";

  var LEAD_LABELS = [
    "Lead Key",
    "Business Name",
    "Email",
    "Phone",
    "Created",
    "Lifecycle Stage",
    "Contact",
    "Trade",
    "Research Notes",
    "Lead Source",
    "Tier",
    "Stage",
  ];
  var CUSTOMER_LABELS = ["Phone", "Research Notes"];
  var RECORD_ID = 3;

  /** the columns Meta writes about the lead itself; every other column is a question and its answer */
  var META_COLUMNS = {
    id: 1,
    created_time: 1,
    ad_id: 1,
    ad_name: 1,
    adset_id: 1,
    adset_name: 1,
    campaign_id: 1,
    campaign_name: 1,
    form_id: 1,
    form_name: 1,
    is_organic: 1,
    platform: 1,
    lead_status: 1,
    email: 1,
    full_name: 1,
    first_name: 1,
    last_name: 1,
    phone_number: 1,
    inbox_url: 1,
  };
  /** the timing question's options, as the form words them */
  var TIMING = {
    "esta_semana_": "Esta semana",
    "en_los_próximos_30_días_": "En los próximos 30 días",
    "más_adelante_": "Más adelante",
    "solo_estoy_buscando_información": "Solo estoy buscando información",
  };

  // ── pure ──────────────────────────────────────────────────────────────────────────────────

  function text(v) {
    return v === null || v === undefined ? "" : String(v).trim();
  }

  /** Meta prefixes ids and phones with a letter and a colon so Sheets keeps them text: "l:", "ag:", "p:" */
  function strip(v) {
    return text(v).replace(/^[a-z]{1,2}:(?=[+\d<(])/, "");
  }

  /** a North American number in E.164; "" for no digits; anything else as typed (the CRM's rule) */
  function e164(raw) {
    var s = strip(raw);
    var digits = s.replace(/\D/g, "");
    if (digits === "") return "";
    if (digits.length === 10) return "+1" + digits;
    if (digits.length === 11 && digits.charAt(0) === "1") return "+" + digits;
    return s;
  }

  function last10(raw) {
    var d = text(raw).replace(/\D/g, "");
    return d.length >= 10 ? d.slice(-10) : "";
  }

  function hex(bytes) {
    var out = "";
    for (var i = 0; i < bytes.length; i++) {
      var b = (bytes[i] & 0xff).toString(16);
      out += b.length === 1 ? "0" + b : b;
    }
    return out;
  }

  /** the CRM's name-based UUID (v5) of the source, the Meta lead id and the phone's digits */
  function leadKey(id, phone, env) {
    var ns = NAMESPACE.replace(/-/g, "").match(/../g).map(function (h) {
      return parseInt(h, 16);
    });
    var name = "ppwk-lead|" + KEY_SOURCE + "|" + text(id).toLowerCase() + "|" +
      e164(phone).replace(/\D/g, "");
    var nameBytes = env.utf8(name).map(function (b) {
      return b & 0xff;
    });
    var h = env.sha1(ns.concat(nameBytes)).slice(0, 16).map(function (b) {
      return b & 0xff;
    });
    h[6] = (h[6] & 0x0f) | 0x50;
    h[8] = (h[8] & 0x3f) | 0x80;
    var s = hex(h);
    return s.slice(0, 8) + "-" + s.slice(8, 12) + "-" + s.slice(12, 16) + "-" +
      s.slice(16, 20) + "-" + s.slice(20);
  }

  function rowObject(header, row) {
    var o = {};
    for (var i = 0; i < header.length; i++) {
      var k = text(header[i]);
      if (k) o[k] = text(row[i]);
    }
    return o;
  }

  function questionLabel(key) {
    if (key.indexOf("cuándo") >= 0) return "Next quote or invoice needed";
    if (key.indexOf("función") >= 0) return "Role in the business";
    if (key.indexOf("dedica") >= 0) return "What the business does";
    return key.replace(/_/g, " ").trim();
  }

  /** an option's key ("de_2_a_5") reads as its words; a typed answer stays as typed */
  function answerWords(value) {
    if (TIMING[value]) return TIMING[value];
    if (value.indexOf("_") >= 0 && !/\s/.test(value)) {
      return value.replace(/_/g, " ").trim();
    }
    return value;
  }

  /** a row of the sheet as the lead the CRM takes */
  function leadOfRow(o, env) {
    var id = strip(o.id);
    var name = o.full_name ||
      [o.first_name, o.last_name].filter(function (s) {
        return !!s;
      }).join(" ");
    var created = new Date(o.created_time);
    if (isNaN(created.getTime())) created = env.now();
    var isTest = [o.full_name, o.first_name, o.phone_number].some(function (v) {
      return text(v).indexOf("<test lead") >= 0;
    });

    var answers = [];
    var trade = "";
    Object.keys(o).forEach(function (key) {
      if (META_COLUMNS[key] || !o[key]) return;
      if (key.indexOf("dedica") >= 0) trade = o[key];
      answers.push(questionLabel(key) + ": " + answerWords(o[key]));
    });

    var utm = [];
    if (o.platform) utm.push("utm_source=" + o.platform);
    utm.push(
      "utm_medium=" + (text(o.is_organic).toLowerCase() === "true" ? "organic" : "paid_social"),
    );
    if (o.campaign_name) utm.push("utm_campaign=" + o.campaign_name);
    if (o.ad_name) utm.push("utm_content=" + o.ad_name);

    var notes = [
      "Facebook lead form (instant form" +
      (o.form_name ? ' "' + o.form_name + '"' : "") + "), sent " +
      env.houston(created) + " Houston time",
    ];
    var ad = [
      o.ad_name ? "Ad: " + o.ad_name : "",
      o.campaign_name ? "campaign " + o.campaign_name : "",
    ].filter(function (s) {
      return !!s;
    });
    if (ad.length) notes.push(ad.join(" · "));
    notes = notes.concat(answers);
    notes.push("Meta lead id: " + id);

    return {
      id: id,
      name: name,
      email: text(o.email).toLowerCase(),
      phone: e164(o.phone_number),
      createdAt: created.toISOString(),
      trade: trade,
      isTest: isTest,
      source: "Facebook instant form · " + utm.join(", "),
      notes: notes.join("\n"),
    };
  }

  // ── Quickbase ─────────────────────────────────────────────────────────────────────────────

  function qb(env, token, method, path, body) {
    var opts = {
      method: method,
      headers: {
        "QB-Realm-Hostname": REALM,
        "Authorization": "QB-USER-TOKEN " + token,
      },
    };
    if (body !== undefined) opts.payload = JSON.stringify(body);
    var res = env.fetch(API + path, opts);
    var parsed = null;
    try {
      parsed = JSON.parse(res.text);
    } catch (_e) {
      parsed = null;
    }
    if (res.code < 200 || res.code >= 300) {
      var why = parsed && (parsed.description || parsed.message) ||
        text(res.text).slice(0, 160);
      throw new Error(
        "Quickbase answered " + res.code + " to " + method.toUpperCase() + " " +
          path.split("?")[0] + (why ? ": " + why : ""),
      );
    }
    return parsed;
  }

  function fieldsByLabel(env, token, table, tableName, labels) {
    var list = qb(env, token, "get", "/fields?tableId=" + table);
    var out = {};
    labels.forEach(function (label) {
      var f = list.filter(function (x) {
        return x.label === label;
      })[0];
      if (!f) {
        throw new Error(
          'Quickbase table ' + tableName + ' has no field named "' + label +
            '" any more. Nothing was written; the script needs that field\'s new name.',
        );
      }
      out[label] = f.id;
    });
    return out;
  }

  /** the tables and fields by name, and the Tiers row named Lead; kept for a day */
  function schema(env, token) {
    var kept = env.props.get("SCHEMA");
    if (kept) {
      try {
        var s = JSON.parse(kept);
        if (env.now().getTime() - s.at < SCHEMA_TTL_MS) return s;
      } catch (_e) { /* read again */ }
    }
    var tables = qb(env, token, "get", "/tables?appId=" + APP_ID);
    var idOf = function (name) {
      var t = tables.filter(function (x) {
        return x.name === name;
      })[0];
      if (!t) throw new Error('Quickbase has no table named "' + name + '" in the CRM app.');
      return t.id;
    };
    var leads = idOf("Leads"), customers = idOf("Customers"), tiers = idOf("Tiers");
    var tierName = fieldsByLabel(env, token, tiers, "Tiers", ["Tier Name"])["Tier Name"];
    var rows = qb(env, token, "post", "/records/query", {
      from: tiers,
      select: [RECORD_ID, tierName],
    }).data;
    var lead = rows.filter(function (r) {
      return text(r[String(tierName)].value) === "Lead";
    })[0];
    if (!lead) throw new Error('Quickbase Tiers has no row named "Lead".');
    var out = {
      at: env.now().getTime(),
      leads: { id: leads, f: fieldsByLabel(env, token, leads, "Leads", LEAD_LABELS) },
      customers: {
        id: customers,
        f: fieldsByLabel(env, token, customers, "Customers", CUSTOMER_LABELS),
      },
      tierLead: Number(lead[String(RECORD_ID)].value),
    };
    env.props.set("SCHEMA", JSON.stringify(out));
    return out;
  }

  function cell(v) {
    return { value: v };
  }

  /** the record of `table` whose phone is this very number, or null */
  function byPhone(env, token, table, lead) {
    var ten = last10(lead.phone);
    if (!ten) return null;
    var phone = table.f["Phone"], notes = table.f["Research Notes"];
    var rows = qb(env, token, "post", "/records/query", {
      from: table.id,
      select: [RECORD_ID, phone, notes],
      where: "{" + phone + ".CT.'" + ten + "'}",
    }).data;
    var hit = rows.filter(function (r) {
      return last10(r[String(phone)].value) === ten;
    })[0];
    if (!hit) return null;
    return {
      rid: Number(hit[String(RECORD_ID)].value),
      notes: text(hit[String(notes)] && hit[String(notes)].value),
    };
  }

  function written(res, what) {
    var m = res && res.metadata || {};
    if (m.lineErrors && Object.keys(m.lineErrors).length) {
      throw new Error("Quickbase refused " + what + ": " + JSON.stringify(m.lineErrors).slice(0, 200));
    }
    return m;
  }

  /** one lead into the CRM: "created:<rid>", "already:<rid>" or "merged:<table>:<rid>" */
  function carry(env, token, s, lead) {
    var L = s.leads, f = L.f;
    var key = leadKey(lead.id, lead.phone, env);
    var same = qb(env, token, "post", "/records/query", {
      from: L.id,
      select: [RECORD_ID],
      where: "{" + f["Lead Key"] + ".EX.'" + key + "'}",
    }).data;
    if (same.length) return "already:" + same[0][String(RECORD_ID)].value;

    var tables = [["leads", L], ["customers", s.customers]];
    for (var i = 0; i < tables.length; i++) {
      var t = tables[i][1];
      var known = byPhone(env, token, t, lead);
      if (!known) continue;
      var row = {};
      row[String(RECORD_ID)] = cell(known.rid);
      row[String(t.f["Research Notes"])] = cell(
        lead.notes + (known.notes ? "\n\n" + known.notes : ""),
      );
      written(
        qb(env, token, "post", "/records", { to: t.id, data: [row] }),
        "the note on record " + known.rid,
      );
      return "merged:" + tables[i][0] + ":" + known.rid;
    }

    var rec = {};
    rec[String(f["Lead Key"])] = cell(key);
    rec[String(f["Business Name"])] = cell(lead.name || lead.email || "Facebook lead " + lead.id);
    rec[String(f["Email"])] = cell(lead.email);
    rec[String(f["Phone"])] = cell(lead.phone);
    rec[String(f["Created"])] = cell(lead.createdAt);
    rec[String(f["Lifecycle Stage"])] = cell("New");
    rec[String(f["Contact"])] = cell(lead.name);
    rec[String(f["Trade"])] = cell(lead.trade);
    rec[String(f["Research Notes"])] = cell(lead.notes);
    rec[String(f["Lead Source"])] = cell(lead.source);
    rec[String(f["Tier"])] = cell(s.tierLead);
    rec[String(f["Stage"])] = cell("New");
    var m = written(
      qb(env, token, "post", "/records", {
        to: L.id,
        data: [rec],
        fieldsToReturn: [RECORD_ID],
      }),
      "the new lead",
    );
    var rid = (m.createdRecordIds || [])[0];
    if (!rid) throw new Error("Quickbase took the new lead but made no record.");
    return "created:" + rid;
  }

  // ── REQ-1280: the team's mail ─────────────────────────────────────────────────────────────

  function alertTo(env) {
    return text(env.props.get("ALERT_TO")) || ALERT_TO;
  }

  /** "Hey, we received a lead": who, how to reach them, what they answered, the record */
  function alertOf(lead, merged, url) {
    var who = lead.name || lead.phone || lead.email || "no name given";
    var lines = [
      merged
        ? "Hey, we received a lead. This one is already in the CRM, so the request was added to the record we had."
        : "Hey, we received a lead.",
      "",
    ];
    [lead.name, lead.phone, lead.email].forEach(function (v) {
      if (v) lines.push(v);
    });
    lines.push("");
    lines = lines.concat(lead.notes.split("\n"));
    lines.push("");
    lines.push("In Quickbase: " + url);
    return {
      subject: "Hey, we received a lead: " + who + (merged ? " (already in the CRM)" : ""),
      body: lines.join("\n"),
    };
  }

  /** mails the team about one carried lead: outcome is "created:<rid>" or "merged:<leads|customers>:<rid>" */
  function tell(env, lead, outcome, s) {
    var parts = outcome.split(":");
    var merged = parts[0] === "merged";
    var table = merged ? s[parts[1]].id : s.leads.id;
    var url = "https://" + REALM + "/db/" + table + "?a=dr&rid=" + parts[parts.length - 1];
    var mail = alertOf(lead, merged, url);
    env.notify(alertTo(env), mail.subject, mail.body);
  }

  /** the mail a real lead sends, made of a made-up lead, to one address — nothing touches Quickbase */
  function sample(env, to) {
    var lead = leadOfRow({
      id: "l:0",
      created_time: env.now().toISOString(),
      ad_name: "Video 1 Script 1 December 2026",
      campaign_name: "DM_PR_LEADS_HOUSTON_ES_ASSIST_PILOT",
      form_name: "DocuMonster Lead Form Dec 2026 v2",
      is_organic: "false",
      platform: "fb",
      "¿cuándo_necesitas_preparar_tu_próxima_cotización_o_factura?": "esta_semana_",
      "¿cuál_es_tu_función_en_el_negocio?": "Dueño",
      "¿a_qué_se_dedica_tu_negocio?": "Remodelación",
      email: "ana@example.com",
      full_name: "Ana Ejemplo",
      phone_number: "p:+17135550100",
    }, env);
    var mail = alertOf(lead, false, "(a link to the lead's record)");
    env.notify(
      to,
      "[sample] " + mail.subject,
      mail.body + "\n\nThis is a sample; no lead came in. Real ones go to " + alertTo(env) +
        " the moment a lead from the Facebook form lands in Quickbase.",
    );
  }

  // ── the pass ──────────────────────────────────────────────────────────────────────────────

  /** the rows with something still to do, tab by tab: not carried yet, or carried with the team's mail owed */
  function pendingRows(env) {
    var all = env.props.all();
    var out = [];
    (env.sheets || []).forEach(function (sheet) {
      var values = sheet.values || [];
      if (values.length < 2) return;
      var header = values[0].map(text);
      if (header.indexOf("id") < 0) return;
      if (header.indexOf("phone_number") < 0 && header.indexOf("email") < 0) return;
      for (var i = 1; i < values.length; i++) {
        var o = rowObject(header, values[i]);
        var id = strip(o.id);
        if (!id) continue;
        var carried = all["s:" + id] || "";
        if (carried && !all["m:" + id]) continue;
        out.push({ o: o, carried: carried });
      }
    });
    return out;
  }

  function sync(env) {
    var token = env.secret.get("QUICKBASE_TOKEN");
    if (!token) return { status: "off" };
    var res = {
      status: "ok",
      pending: 0,
      created: 0,
      merged: 0,
      already: 0,
      tests: 0,
      alerted: 0,
      failed: 0,
    };
    try {
      var pending = pendingRows(env);
      res.pending = pending.length;
      var s = null;
      var mailError = null;
      pending.slice(0, MAX_PER_PASS).forEach(function (p) {
        var lead = leadOfRow(p.o, env);
        var outcome = p.carried;
        if (!outcome) {
          if (lead.isTest) {
            env.props.set("s:" + lead.id, "test");
            res.tests++;
            return;
          }
          s = s || schema(env, token);
          outcome = carry(env, token, s, lead);
          env.props.set("s:" + lead.id, outcome);
          if (outcome.indexOf("created:") === 0) res.created++;
          else if (outcome.indexOf("merged:") === 0) res.merged++;
          else res.already++;
          // REQ-1280 — a lead that was already there under its key is no news; the others are owed a mail
          if (outcome.indexOf("already:") === 0) return;
          env.props.set("m:" + lead.id, "1");
        }
        // the mail failing must not keep the next lead out of Quickbase: note it, go on, fail the pass at the end
        try {
          s = s || schema(env, token);
          tell(env, lead, outcome, s);
          env.props.remove("m:" + lead.id);
          res.alerted++;
        } catch (e) {
          mailError = mailError || new Error(
            "The lead is in Quickbase, but the team's email about it could not be sent: " +
              String(e && e.message || e),
          );
        }
      });
      if (mailError) throw mailError;
      if (env.props.get("LAST_ERROR")) env.props.set("LAST_ERROR", "");
      if (res.pending) env.props.set("LAST_OK_AT", env.now().toISOString());
    } catch (e) {
      var message = String(e && e.message || e).split(token).join("[token]");
      res.status = "error";
      res.failed = 1;
      res.error = message;
      var now = env.now();
      env.props.set("LAST_ERROR", now.toISOString() + " " + message);
      var last = Number(env.props.get("LAST_ALERT_AT") || 0);
      if (now.getTime() - last >= ALERT_EVERY_MS) {
        env.props.set("LAST_ALERT_AT", String(now.getTime()));
        try {
          env.alert(
            "The Facebook leads sheet hit a problem carrying a lead.\n\n" + message +
              "\n\nNothing is lost: the row stays on the sheet and the script tries again every minute. " +
              "This note is sent at most once an hour while the problem lasts.",
          );
        } catch (_e) { /* the alert is best effort */ }
      }
    }
    if (res.pending || res.status !== "ok") env.log("fb-leads " + describe(res));
    return res;
  }

  function describe(res) {
    if (!res) return "nothing ran (another pass was running).";
    if (res.status === "off") return "off: no Quickbase token is stored.";
    if (res.status === "error") return "failed: " + res.error;
    return "new in Quickbase " + res.created + ", added to an existing record " + res.merged +
      ", already there " + res.already + ", Meta test leads passed over " + res.tests +
      ", team emails sent " + res.alerted + ".";
  }

  /** does Quickbase take this token for the CRM app? */
  function checkToken(env, token) {
    try {
      var tables = qb(env, token, "get", "/tables?appId=" + APP_ID);
      var hasLeads = tables.some(function (t) {
        return t.name === "Leads";
      });
      return hasLeads ? { ok: true } : { ok: false, message: "it cannot see the Leads table." };
    } catch (e) {
      return { ok: false, message: String(e && e.message || e).split(token).join("[token]") };
    }
  }

  /** the real world, as Google gives it to a script bound to the sheet */
  function googleEnv() {
    var p = PropertiesService.getScriptProperties();
    var mine = PropertiesService.getUserProperties();
    var signed = function (bytes) {
      return bytes.map(function (b) {
        return b > 127 ? b - 256 : b;
      });
    };
    return {
      sheets: SpreadsheetApp.getActiveSpreadsheet().getSheets().map(function (sh) {
        return { name: sh.getName(), values: sh.getDataRange().getDisplayValues() };
      }),
      fetch: function (url, o) {
        var opts = { method: o.method || "get", headers: o.headers, muteHttpExceptions: true };
        if (o.payload !== undefined) {
          opts.payload = o.payload;
          opts.contentType = "application/json";
        }
        var r = UrlFetchApp.fetch(url, opts);
        return { code: r.getResponseCode(), text: r.getContentText() };
      },
      props: {
        get: function (k) {
          return p.getProperty(k);
        },
        set: function (k, v) {
          p.setProperty(k, String(v));
        },
        all: function () {
          return p.getProperties();
        },
        remove: function (k) {
          p.deleteProperty(k);
        },
      },
      secret: {
        get: function (k) {
          return mine.getProperty(k);
        },
      },
      sha1: function (bytes) {
        return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_1, signed(bytes));
      },
      utf8: function (s) {
        return Utilities.newBlob(s).getBytes();
      },
      now: function () {
        return new Date();
      },
      houston: function (d) {
        return Utilities.formatDate(d, "America/Chicago", "EEE, MMM d, yyyy, h:mm a");
      },
      alert: function (m) {
        MailApp.sendEmail(
          Session.getEffectiveUser().getEmail(),
          "DocuMonster FB Leads sheet: a lead did not reach Quickbase",
          m,
        );
      },
      notify: function (to, subject, body) {
        MailApp.sendEmail(to, subject, body, { name: "DocuMonster leads" });
      },
      log: function (m) {
        console.log(m);
      },
    };
  }

  return {
    strip: strip,
    e164: e164,
    leadKey: leadKey,
    rowObject: rowObject,
    leadOfRow: leadOfRow,
    sync: sync,
    sample: sample,
    alertTo: alertTo,
    describe: describe,
    checkToken: checkToken,
    googleEnv: googleEnv,
  };
})();

// ── what Google calls ───────────────────────────────────────────────────────────────────────

var FB_LEADS_TRIGGER = "syncFacebookLeads";

/** the minute's pass (the time trigger runs this); one at a time */
function syncFacebookLeads() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return null;
  try {
    return FB_LEADS.sync(FB_LEADS.googleEnv());
  } finally {
    lock.releaseLock();
  }
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu("Quickbase")
    .addItem("Turn on lead sync…", "turnOnQuickbaseSync")
    .addItem("Sync now", "syncNowFromMenu")
    .addItem("Status", "showSyncStatus")
    .addItem("Send me a sample lead alert", "sendSampleLeadAlert")
    .addSeparator()
    .addItem("Turn off", "turnOffQuickbaseSync")
    .addToUi();
}

function fbLeadsTriggers_() {
  return ScriptApp.getProjectTriggers().filter(function (t) {
    return t.getHandlerFunction() === FB_LEADS_TRIGGER;
  });
}

/** asks for the Quickbase token, checks it, stores it, starts the every-minute trigger, runs once */
function turnOnQuickbaseSync() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt(
    "Quickbase lead sync",
    "Paste the Quickbase user token. It is stored under your Google account only and never shown again.",
    ui.ButtonSet.OK_CANCEL,
  );
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var token = String(r.getResponseText() || "").trim();
  if (!token) {
    ui.alert("No token was entered. Nothing changed.");
    return;
  }
  var check = FB_LEADS.checkToken(FB_LEADS.googleEnv(), token);
  if (!check.ok) {
    ui.alert("Quickbase did not take that token: " + check.message + "\n\nNothing changed.");
    return;
  }
  PropertiesService.getUserProperties().setProperty("QUICKBASE_TOKEN", token);
  PropertiesService.getScriptProperties().deleteProperty("SCHEMA");
  fbLeadsTriggers_().forEach(function (t) {
    ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger(FB_LEADS_TRIGGER).timeBased().everyMinutes(1).create();
  var res = syncFacebookLeads();
  ui.alert(
    "Lead sync is on. A new row reaches Quickbase within a minute, and each new lead is emailed to " +
      FB_LEADS.alertTo(FB_LEADS.googleEnv()) + ".\n\nFirst pass: " + FB_LEADS.describe(res),
  );
}

function syncNowFromMenu() {
  SpreadsheetApp.getUi().alert(FB_LEADS.describe(syncFacebookLeads()));
}

function showSyncStatus() {
  var p = PropertiesService.getScriptProperties().getProperties();
  var carried = Object.keys(p).filter(function (k) {
    return k.indexOf("s:") === 0;
  }).length;
  SpreadsheetApp.getUi().alert(
    "Lead sync is " +
      (PropertiesService.getUserProperties().getProperty("QUICKBASE_TOKEN") &&
          fbLeadsTriggers_().length
        ? "ON"
        : "OFF") +
      ".\nRows looked at so far: " + carried +
      "\nLast row carried: " + (p.LAST_OK_AT || "none yet") +
      "\nLast problem: " + (p.LAST_ERROR || "none") +
      "\nEach new lead is emailed to: " + (String(p.ALERT_TO || "").trim() || FB_LEADS.alertTo({
        props: {
          get: function () {
            return null;
          },
        },
      })),
  );
}

/** REQ-1280 — the mail a real lead sends, to whoever clicked; nothing is written anywhere */
function sendSampleLeadAlert() {
  var me = Session.getEffectiveUser().getEmail();
  FB_LEADS.sample(FB_LEADS.googleEnv(), me);
  SpreadsheetApp.getUi().alert("A sample lead alert was sent to " + me + ".");
}

function turnOffQuickbaseSync() {
  fbLeadsTriggers_().forEach(function (t) {
    ScriptApp.deleteTrigger(t);
  });
  PropertiesService.getUserProperties().deleteProperty("QUICKBASE_TOKEN");
  SpreadsheetApp.getUi().alert(
    "Lead sync is off and the token is removed. Rows already carried stay in Quickbase.",
  );
}
