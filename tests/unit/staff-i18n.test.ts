import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { STAFF_EN } from "@/messages/staff-en";
import { messages } from "@/messages/public";
import es from "@/messages/es.json";
import en from "@/messages/en.json";
import { trStaff, enPattern } from "@/lib/staff-i18n";
import { ENTITIES } from "@/lib/admin/entities";
import { SETTING_DEFS, SETTING_GROUPS } from "@/lib/settings";
import { ROLE_LABELS } from "@/lib/auth/permissions";

const ROOT = path.resolve(import.meta.dirname, "../..");

/** Developer-facing messages that are not shown to staff. */
const IGNORE = new Set(["AUTH_SECRET must be set (at least 32 characters)"]);

/**
 * Staff texts written in the code: <T> and <Opt> children, tr()/trStaff()/staffText() arguments,
 * string props of the UI components, flash messages, labels and task titles in lib, and Error
 * messages. A template literal becomes a pattern key ("Pago vencido: {a} {b}").
 */
function staffTexts(): Map<string, string> {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(f)) files.push(p);
    }
  };
  for (const d of ["app/(admin)", "app/login", "lib", "components"]) walk(path.join(ROOT, d));

  const out = new Map<string, string>();
  const add = (s: string, where: string) => {
    s = s.replace(/\s+/g, " ").trim();
    if (/[A-Za-zÁ-úñ]/.test(s) && !IGNORE.has(s) && !out.has(s)) out.set(s, where);
  };
  const PROPS = new Set(["title", "subtitle", "label", "hint", "confirm", "pendingText", "placeholder", "aria-label", "help"]);
  for (const f of files) {
    const rel = path.relative(ROOT, f);
    const sf = ts.createSourceFile(f, fs.readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true, f.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const staffUi = rel.startsWith("app/(admin)") || rel.startsWith("app/login");
    const staffLib = /^lib\/(settings|admin|tasks|inbox|bridal|payments|calendar|cron|clients)/.test(rel) || rel === "lib/actions.ts";
    const loc = (n: ts.Node) => `${rel}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
    const lit = (n: ts.Node | undefined) => (n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : null);
    const tpl = (n: ts.Node | undefined): string | null => {
      if (!n) return null;
      const l = lit(n);
      if (l !== null) return l;
      if (!ts.isTemplateExpression(n)) return null;
      return n.head.text + n.templateSpans.map((sp, i) => `{${"abcdefgh"[i]}}${sp.literal.text}`).join("");
    };
    /** The string literals an expression can evaluate to: "a", c ? "a" : "b", x ?? "a". */
    const branches = (e: ts.Node | undefined, leaf: (n: ts.Node) => string | null = lit): string[] => {
      if (!e) return [];
      const v = leaf(e);
      if (v !== null) return [v];
      if (ts.isParenthesizedExpression(e)) return branches(e.expression, leaf);
      if (ts.isConditionalExpression(e)) return [...branches(e.whenTrue, leaf), ...branches(e.whenFalse, leaf)];
      if (ts.isBinaryExpression(e) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(e.operatorToken.kind)) return branches(e.right, leaf);
      return [];
    };
    const values = (o: ts.ObjectLiteralExpression) => o.properties.flatMap((p) => (ts.isPropertyAssignment(p) && lit(p.initializer) !== null ? [lit(p.initializer)!] : []));
    // const LABEL = { a: "Uno", b: "Dos" } in this file, for <T>{LABEL[k]}</T>
    const maps = new Map<string, ts.ObjectLiteralExpression>();
    const findMaps = (n: ts.Node) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isObjectLiteralExpression(n.initializer)) maps.set(n.name.text, n.initializer);
      ts.forEachChild(n, findMaps);
    };
    findMaps(sf);
    const objectValues = (e: ts.Node | undefined): string[] => {
      if (e && ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return objectValues(e.left);
      if (e && ts.isElementAccessExpression(e) && ts.isObjectLiteralExpression(e.expression)) return values(e.expression);
      return [];
    };
    const mapValues = (e: ts.Node | undefined): string[] => {
      if (e && ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return mapValues(e.left);
      if (e && ts.isElementAccessExpression(e) && ts.isIdentifier(e.expression) && maps.has(e.expression.text)) return values(maps.get(e.expression.text)!);
      return [];
    };
    const visit = (n: ts.Node) => {
      if (ts.isJsxElement(n)) {
        const tag = n.openingElement.tagName.getText();
        if (tag === "T" || tag === "Opt")
          for (const c of n.children) {
            if (ts.isJsxText(c)) add(c.text, loc(c));
            else if (ts.isJsxExpression(c)) {
              // <T>{x ? "En curso" : "Siguiente cita"}</T>, <T>{{ a: "Uno", b: "Dos" }[k]}</T>
              for (const v of branches(c.expression)) add(v, loc(c));
              for (const v of [...objectValues(c.expression), ...mapValues(c.expression)]) add(v, loc(c));
            }
          }
        if (staffUi && /^(Badge|Empty|SubmitButton)$/.test(tag)) for (const c of n.children) if (ts.isJsxText(c)) add(c.text, loc(c));
      }
      if (staffUi && ts.isJsxAttribute(n) && n.initializer && /^[A-Z]/.test((n.parent.parent as ts.JsxOpeningLikeElement).tagName.getText())) {
        // components translate their props; plain elements must use tr()
        const name = n.name.getText();
        const e = ts.isStringLiteral(n.initializer) ? n.initializer : ts.isJsxExpression(n.initializer) ? n.initializer.expression : undefined;
        if (PROPS.has(name)) for (const v of branches(e)) add(v, loc(n));
        if (name === "items" && e && ts.isArrayLiteralExpression(e)) // <Dl items={[["Label", value], …]} />
          for (const row of e.elements) if (ts.isArrayLiteralExpression(row) && lit(row.elements[0]) !== null) add(lit(row.elements[0])!, loc(row));
      }
      if (ts.isCallExpression(n) && ["tr", "trStaff", "staffText"].includes(n.expression.getText())) {
        const a = n.arguments[0];
        if (lit(a) !== null) add(lit(a)!, loc(n));
        for (const v of branches(a)) add(v, loc(n));
        // tr({ time_off: "Libre", … }[kind])
        if (a && ts.isBinaryExpression(a)) for (const s of [a.left, a.right]) for (const v of objectValues(s)) add(v, loc(n));
        for (const v of objectValues(a)) add(v, loc(n));
      }
      // priceField("studioPriceCents", "Novia en el estudio", …): a local helper that renders <Field label>
      if (ts.isCallExpression(n) && n.expression.getText() === "priceField" && lit(n.arguments[1]) !== null) add(lit(n.arguments[1])!, loc(n));
      if ((staffUi || staffLib) && ts.isPropertyAssignment(n) && /^(ok|error|label|hint|title|help|nextAction|message|description)$/.test(n.name.getText())) {
        for (const v of branches(n.initializer, tpl)) if (/[a-záéíóúñ] /.test(v) || /^[A-ZÁÉÍÓÚ¿¡][a-záéíóúñ]/.test(v)) add(v, loc(n));
      }
      if (ts.isNewExpression(n) && n.expression.getText() === "Error" && tpl(n.arguments?.[0])) add(tpl(n.arguments![0])!, loc(n));
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return out;
}

/** Spanish texts the client also sees already have English in messages/public.ts. */
function publicTexts(): Set<string> {
  const out = new Set<string>();
  const walk = (o: unknown) => {
    if (typeof o === "string") out.add(o);
    else if (o && typeof o === "object") Object.values(o).forEach(walk);
  };
  walk(messages("es"));
  return out;
}

const has = (k: string, pub = publicTexts()) => Object.hasOwn(STAFF_EN, k) || pub.has(k);
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("staff app English", () => {
  it("every staff text in the code has an English entry", () => {
    const pub = publicTexts();
    const texts = staffTexts();
    expect(texts.size).toBeGreaterThan(500); // the scan found the code
    const missing = [...texts].filter(([k]) => !has(k, pub)).map(([k, where]) => `${where}  ${JSON.stringify(k)}`);
    expect(missing).toEqual([]);
  });

  it("settings, entity editor, roles and groups have English labels", () => {
    const pub = publicTexts();
    const texts: string[] = [...Object.values(ROLE_LABELS), ...SETTING_GROUPS.map((g) => g.title)];
    for (const d of Object.values(SETTING_DEFS) as { label: string; help?: string }[]) texts.push(d.label, ...(d.help ? [d.help] : []));
    for (const e of Object.values(ENTITIES) as { title: string; description?: string; fields: { label: string; help?: string; options?: { label: string }[] }[] }[]) {
      texts.push(e.title, ...(e.description ? [e.description] : []));
      for (const f of e.fields) texts.push(f.label, ...(f.help ? [f.help] : []), ...(f.options ?? []).map((o) => o.label));
    }
    const missing = texts.filter((k) => /[a-záéíóúñ]/.test(k) && !has(k, pub));
    expect([...new Set(missing)]).toEqual([]);
  });

  it("English entries keep the same {placeholders}", () => {
    const bad = Object.entries(STAFF_EN).filter(([k, v]) => placeholders(k).join() !== placeholders(v).join());
    expect(bad).toEqual([]);
  });

  it("every enum label has English", () => {
    const missing = Object.entries(es).flatMap(([g, items]) =>
      Object.keys(items).filter((k) => !(en as Record<string, Record<string, string>>)[g]?.[k]).map((k) => `${g}.${k}`));
    expect(missing).toEqual([]);
  });

  it("translates exact texts, patterns and their pieces, and leaves Spanish alone", () => {
    expect(trStaff("Guardar", "en")).toBe("Save");
    expect(trStaff("Guardar", "es")).toBe("Guardar");
    expect(trStaff("Hola, {name}", "en", { name: "Ana" })).toBe("Hi, Ana");
    // a task title stored in Spanish
    expect(trStaff("Pago vencido: Anticipo $1,500", "en")).toBe("Overdue payment: Deposit $1,500");
    expect(trStaff("Avisar a Laura que sáb 14 mar 2027 se ocupó", "en")).toBe("Tell Laura that Sat, Mar 14, 2027 was taken"); // the stored date too
    expect(trStaff("Nueva novia: Ana Gómez (mié 5 ene 2028). Revisa y envía la cotización.", "en")).toBe("New bride: Ana Gómez (Wed, Jan 5, 2028). Check and send the quote.");
    // a flash message that wraps another message
    expect(trStaff("No se pudo borrar: Tu rol no tiene permiso para hacer este cambio.. Si está en uso, desactívalo en su lugar.", "en"))
      .toBe("Could not delete: Your role is not allowed to make this change.. If it is in use, deactivate it instead.");
    // a client error shown on a staff screen comes from messages/public.ts
    const taken = messages("es").errors.slotTakenNow;
    expect(trStaff(taken, "en")).toBe(messages("en").errors.slotTakenNow);
    // unknown text stays as written (e.g. a name)
    expect(trStaff("María López", "en")).toBe("María López");
  });

  it("turns Spanish date patterns into English ones", () => {
    expect(enPattern("EEEE d 'de' MMMM yyyy")).toBe("EEEE, MMMM d, yyyy");
    expect(enPattern("EEE d MMM, HH:mm")).toBe("EEE, MMM d, h:mm a");
    expect(enPattern("EEE d MMM yyyy")).toBe("EEE, MMM d, yyyy");
    expect(enPattern("HH:mm")).toBe("h:mm a");
  });
});
