import type { RequestAnswer } from "../shared/schema.js";

type Locale = "en" | "tr";
export type Reply = { id: string; kind: "meeting" | "message"; name: string; email: string; locale: Locale; person: string; assistant: string; answer: RequestAnswer };

const TEXT = {
  en: {
    hello: (n: string) => `Hello ${n},`, sign: (a: string, p: string) => `${a}, ${p}'s assistant`, when: "When", where: "Where", minutes: (n: number) => `${n} minutes`,
    subject: { meeting: (p: string) => `Your meeting request to ${p}`, message: (p: string) => `Your message to ${p}` },
    accepted: { meeting: (p: string) => `${p} would like to meet you.`, message: (p: string) => `${p} has read your message.` },
    declined: { meeting: (p: string) => `${p} cannot meet this time.`, message: (p: string) => `${p} has read your message and cannot help with it this time.` },
    done: { meeting: (p: string) => `${p} has taken care of your request.`, message: (p: string) => `${p} has taken care of your message.` },
    title: (p: string, n: string) => `${p} and ${n}`,
  },
  tr: {
    hello: (n: string) => `Merhaba ${n},`, sign: (a: string, p: string) => `${a}, ${p} adına`, when: "Ne zaman", where: "Nerede", minutes: (n: number) => `${n} dakika`,
    subject: { meeting: (p: string) => `${p} ile görüşme isteğiniz`, message: (p: string) => `${p} için bıraktığınız mesaj` },
    accepted: { meeting: (p: string) => `${p} sizinle görüşmek istiyor.`, message: (p: string) => `${p} mesajınızı okudu.` },
    declined: { meeting: (p: string) => `${p} bu kez görüşemeyecek.`, message: (p: string) => `${p} mesajınızı okudu, bu kez yardımcı olamayacak.` },
    done: { meeting: (p: string) => `${p} isteğinizle ilgilendi.`, message: (p: string) => `${p} mesajınızla ilgilendi.` },
    title: (p: string, n: string) => `${p} ve ${n}`,
  },
};

/** The mail a visitor gets once the owner has answered. */
export function replyMail(r: Reply) {
  const t = TEXT[r.locale], { status, reply, meeting } = r.answer;
  const when = meeting && new Intl.DateTimeFormat(r.locale, { dateStyle: "full", timeStyle: "short", timeZone: meeting.zone }).format(new Date(meeting.start));
  return {
    subject: t.subject[r.kind](r.person),
    text: [
      t.hello(r.name), "", t[status][r.kind](r.person), ...(reply ? ["", reply] : []),
      ...(meeting ? ["", `${t.when}: ${when} (${meeting.zone}), ${t.minutes(meeting.minutes)}`, ...(meeting.place ? [`${t.where}: ${meeting.place}`] : [])] : []),
      "", t.sign(r.assistant, r.person),
    ].join("\n"),
  };
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, "");
/** RFC 5545: commas, semicolons, backslashes and line breaks have a meaning, so they are escaped. */
const escape = (s: string) => s.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").replace(/[\\;,]/g, "\\$&").replace(/\n/g, "\\n");
/** Lines are at most 75 bytes; a longer one goes on after a space. */
const fold = (line: string) => {
  const out: string[] = [];
  let now = "";
  for (const ch of line) {
    if (Buffer.byteLength(now + ch) > (out.length ? 74 : 75)) { out.push(now); now = ""; }
    now += ch;
  }
  return [...out, now].join("\r\n ");
};

/** A calendar entry that mail programs offer to accept. */
export function calendarEntry(r: Reply, from: string, host: string, now = new Date()) {
  const m = r.answer.meeting;
  if (!m || r.answer.status !== "accepted") return null;
  const start = new Date(m.start);
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//OpenWhoami//EN", "METHOD:REQUEST", "BEGIN:VEVENT",
    // The same id and a later sequence, so a second answer moves the entry instead of adding one.
    `UID:request-${r.id}@${host}`, `SEQUENCE:${Math.floor(now.getTime() / 1000)}`, `DTSTAMP:${stamp(now)}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(new Date(+start + m.minutes * 60_000))}`,
    `SUMMARY:${escape(TEXT[r.locale].title(r.person, r.name))}`, ...(m.place ? [`LOCATION:${escape(m.place)}`] : []), ...(r.answer.reply ? [`DESCRIPTION:${escape(r.answer.reply)}`] : []),
    `ORGANIZER:mailto:${from}`, `ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${r.email}`, "END:VEVENT", "END:VCALENDAR", "",
  ].map(fold).join("\r\n");
}
