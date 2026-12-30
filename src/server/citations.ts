import { FENCE, ID, mapStrings } from "../shared/answer.js";
import type { Statement } from "../shared/schema.js";
import type { AgentEvent } from "./agent.js";

// A line start is always a real "\n" here: `drain` puts one in front where the text begins a line.
const OPENER = /(\n)([ \t]*)```[ \t]*([\w.+-]*)[ \t]*\n/;
const CLOSER = /(^|\n)[ \t]*`{3,}[ \t]*\n/;
const CLOSER_END = /(^|\n)[ \t]*`{3,}[ \t]*$/;

/**
 * Lets a citation through only when the model was really given that fact.
 *
 * Text is checked as it arrives, holding back an unfinished `[f12]`. A fenced block of OpenUI Lang is
 * kept back until it is whole, because an id inside a string cannot be judged in pieces; then every
 * string in it is checked at once. Fences can be cut anywhere, so an unfinished opening line is held too.
 */
export class Citations {
  private offered = new Map<string, Statement>();
  private cited = new Set<string>();
  private held = "";
  private raw = "";
  private body = "";
  private mode: "text" | "ui" | "code" = "text";
  private lineStart = true;
  offer(facts: Statement[]) { for (const f of facts) this.offered.set(f.id, f); }
  used() { return [...this.cited].map((id) => this.offered.get(id)!); }
  /** Forgets what was held back, for when another model starts the answer over. */
  reset() { this.held = this.raw = this.body = ""; this.mode = "text"; this.lineStart = true; }

  /** Forgets the words and what they cited. The facts that were given may still be cited. */
  startOver() { this.reset(); this.held = ""; this.cited.clear(); }

  *write(text: string): Generator<AgentEvent> { this.raw += text; yield* this.drain(false); }
  *flush(): Generator<AgentEvent> {
    yield* this.drain(true);
    // A block that was cut off is shown as far as it goes.
    if (this.mode === "ui") yield* this.emit(this.sanitize(this.body), "```" + FENCE + "\n", "");
    yield* this.plainFlush();
    this.reset();
  }

  private *drain(final: boolean): Generator<AgentEvent> {
    for (;;) {
      if (this.mode === "text") {
        const m = OPENER.exec((this.lineStart ? "\n" : "") + this.raw);
        if (!m) {
          const nl = this.raw.lastIndexOf("\n") + 1;
          const tail = this.raw.slice(this.lineStart ? nl : nl || this.raw.length);
          // Only a line start can begin a fence; keep back what may still turn into one.
          const cut = !final && /^[ \t]*(`[^\n]*)?$/.test(tail) && (this.lineStart || nl > 0) ? this.raw.length - tail.length : this.raw.length;
          yield* this.plain(this.raw.slice(0, cut));
          this.raw = this.raw.slice(cut);
          return;
        }
        const offset = this.lineStart ? 1 : 0;
        const at = m.index + m[1]!.length - offset;
        const lead = this.raw.slice(0, Math.max(0, at));
        yield* this.plain(lead);
        yield* this.plainFlush();
        const end = m.index + m[0].length - offset;
        if (m[3] === FENCE || m[3] === "openui") { this.mode = "ui"; this.body = ""; }
        else { this.mode = "code"; yield* this.plain(this.raw.slice(Math.max(0, at), end)); yield* this.plainFlush(); }
        this.raw = this.raw.slice(end);
        this.lineStart = true;
      } else if (this.mode === "ui") {
        this.body += this.raw; this.raw = "";
        const c = CLOSER.exec(this.body) ?? (final ? CLOSER_END.exec(this.body) : null);
        if (!c) return;
        const code = this.body.slice(0, c.index);
        this.raw = this.body.slice(c.index + c[0].length);
        this.body = ""; this.mode = "text"; this.lineStart = true;
        yield* this.emit(this.sanitize(code), "```" + FENCE + "\n", "\n```\n");
      } else {
        const c = CLOSER.exec((this.lineStart ? "\n" : "") + this.raw) ?? (final ? CLOSER_END.exec("\n" + this.raw) : null);
        if (!c) { const nl = this.raw.lastIndexOf("\n") + 1; yield* this.plain(this.raw.slice(0, nl)); yield* this.plainFlush(); this.raw = this.raw.slice(nl); if (final) { yield* this.plain(this.raw); this.raw = ""; } return; }
        const end = c.index + c[0].length - (this.lineStart ? 1 : 0);
        yield* this.plain(this.raw.slice(0, end)); yield* this.plainFlush();
        this.raw = this.raw.slice(end); this.mode = "text"; this.lineStart = true;
      }
    }
  }

  private *emit(code: string, open: string, close: string): Generator<AgentEvent> {
    this.lineStart = true;
    yield { type: "text", text: open + code + close };
  }

  /** Ids in strings of a block: real ones stay, invented ones become empty. Notes written as [f12] in a sentence are checked like text. */
  private sanitize(code: string) {
    return mapStrings(code, (v) => {
      const id = v.trim();
      if (ID.test(id)) { if (this.offered.has(id)) { this.cited.add(id); return v; } return ""; }
      return /\[\s*f\d/.test(v) ? this.check(v) : v;
    });
  }

  *plain(text: string): Generator<AgentEvent> {
    if (!text) return;
    this.lineStart = text.endsWith("\n");
    this.held += text;
    // A citation can arrive in pieces, so keep back an unfinished one.
    const cut = this.held.search(/\s?(?:\[[f\d,\s]{0,60})?$/);
    const ready = this.check(this.held.slice(0, cut));
    this.held = this.held.slice(cut);
    if (ready) yield { type: "text", text: ready };
  }
  private *plainFlush(): Generator<AgentEvent> {
    const rest = this.check(this.held);
    this.held = "";
    if (rest) yield { type: "text", text: rest };
  }
  private check(text: string) {
    return text.replace(/\s?\[(f\d+(?:\s*,\s*f\d+)*)\]/g, (match, list: string) => {
      const real = list.split(",").map((s) => s.trim()).filter((id) => this.offered.has(id));
      for (const id of real) this.cited.add(id);
      return real.length ? `${match.startsWith("[") ? "" : " "}${real.map((id) => `[${id}]`).join("")}` : "";
    });
  }
}
