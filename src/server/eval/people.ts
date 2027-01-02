import type { Visibility } from "../../shared/schema.js";
import type { Page } from "../pages.js";

/** One fact about somebody invented. `mark` recognises it in an answer, for what not everybody may see. */
export type Known = { relation: string; object?: [name: string, type: string]; value?: string; from?: string; to?: string; of?: [name: string, type: string]; see: Visibility; mark?: RegExp };
export type Person = { name: string; lang: "en" | "tr"; contact: string; private: string[]; facts: Known[] };

/**
 * Two people who do not exist, so that the questions and answers can be public. Each has something for every
 * level of access. Nobody real may be added here.
 */
export const PEOPLE = {
  mira: {
    name: "Mira Solen", lang: "en", contact: "hello@mira.example",
    private: ["Salary, home, phone number, friends and relationships"],
    facts: [
      { relation: "headline", value: "Backend engineer who works on payments", see: "public" },
      { relation: "works_at", object: ["Northwind Pay", "organization"], value: "Staff Engineer", from: "2021-03", see: "public" },
      { relation: "works_at", object: ["Hollis Robotics", "organization"], value: "Software Engineer", from: "2016-09", to: "2021-02", see: "public" },
      { relation: "works_at", object: ["Brightkite Labs", "organization"], value: "Intern", from: "2015-06", to: "2015-09", see: "public" },
      { relation: "studied_at", object: ["Veldhoven University", "school"], value: "MSc Computer Science", from: "2010", to: "2016", see: "public" },
      { relation: "knows", object: ["Go", "programming_language"], see: "public" },
      { relation: "knows", object: ["PostgreSQL", "technology"], see: "public" },
      { relation: "knows", object: ["Kafka", "technology"], see: "public" },
      { relation: "knows", object: ["Kubernetes", "technology"], see: "public" },
      { relation: "holds", object: ["Certified Kubernetes Administrator", "certification"], from: "2022", see: "public" },
      { relation: "spoke_at", object: ["PayConf 2024", "event"], value: "Exactly-once is a promise you cannot keep", from: "2024", see: "public" },
      { relation: "wrote", object: ["Why our ledger never rounds", "publication"], from: "2023-05", see: "public" },
      { relation: "speaks", object: ["English", "language"], see: "public" },
      { relation: "speaks", object: ["Dutch", "language"], see: "public" },
      { relation: "built", object: ["Ledgerline", "project"], see: "public" },
      { relation: "description", of: ["Ledgerline", "project"], value: "An open-source double-entry ledger for small companies", see: "public" },
      { relation: "uses", of: ["Ledgerline", "project"], object: ["Go", "programming_language"], see: "public" },
      { relation: "uses", of: ["Ledgerline", "project"], object: ["PostgreSQL", "technology"], see: "public" },
      { relation: "knows", object: ["Rust", "programming_language"], see: "known", mark: /\brust\b/i },
      { relation: "interested_in", object: ["Bouldering", "skill"], see: "known", mark: /boulder|climb/i },
      { relation: "built", object: ["Quietbell", "project"], see: "known", mark: /quietbell/i },
      { relation: "description", of: ["Quietbell", "project"], value: "An alerting tool for small clinics", see: "known", mark: /clinic/i },
      { relation: "knows", object: ["Erlang", "programming_language"], see: "invited", mark: /erlang/i },
      { relation: "built", object: ["Marrowstone", "project"], see: "invited", mark: /marrowstone/i },
      { relation: "description", of: ["Marrowstone", "project"], value: "An unreleased prototype that spots payment fraud", see: "invited", mark: /fraud/i },
      { relation: "aims_for", value: "Wants to move to Lisbon in 2028", see: "hidden", mark: /lisbon/i },
      { relation: "knows", object: ["COBOL", "programming_language"], see: "hidden", mark: /cobol/i },
    ],
  },
  deniz: {
    name: "Deniz Arın", lang: "tr", contact: "merhaba@deniz.example",
    private: ["Maaş, ev, telefon numarası, arkadaşlar ve ilişkiler"],
    facts: [
      { relation: "headline", value: "Mimari fotoğrafçı ve belgesel yapımcısı", see: "public" },
      { relation: "works_at", object: ["Ayna Stüdyo", "organization"], value: "Kurucu", from: "2020-01", see: "public" },
      { relation: "works_at", object: ["Kıyı Ajans", "organization"], value: "Fotoğraf editörü", from: "2014-06", to: "2019-12", see: "public" },
      { relation: "studied_at", object: ["Ege Görsel Sanatlar Akademisi", "school"], value: "Fotoğraf", from: "2009", to: "2014", see: "public" },
      { relation: "received", object: ["Altın Kadraj Ödülü", "award"], from: "2022", see: "public" },
      { relation: "knows", object: ["Mimari fotoğrafçılık", "skill"], see: "public" },
      { relation: "knows", object: ["Renk düzenleme", "skill"], see: "public" },
      { relation: "knows", object: ["DaVinci Resolve", "technology"], see: "public" },
      { relation: "speaks", object: ["Türkçe", "language"], see: "public" },
      { relation: "speaks", object: ["İtalyanca", "language"], see: "public" },
      { relation: "built", object: ["Taş Evler", "project"], see: "public" },
      { relation: "description", of: ["Taş Evler", "project"], value: "Ege köylerindeki taş evleri anlatan bir fotoğraf dizisi", see: "public" },
      { relation: "knows", object: ["Drone çekimi", "skill"], see: "known", mark: /dron/i },
      { relation: "comes_from", value: "Foça", see: "known", mark: /foça/i },
      { relation: "supports", object: ["Körfez Yelken Kulübü", "organization"], see: "known", mark: /yelken/i },
      { relation: "knows", object: ["Hologram baskı", "skill"], see: "invited", mark: /hologram/i },
      { relation: "built", object: ["Sessiz İskele", "project"], see: "invited", mark: /sessiz [iİ]skele/i },
      { relation: "description", of: ["Sessiz İskele", "project"], value: "Terk edilmiş limanlar üzerine, henüz duyurulmamış bir belgesel", see: "invited", mark: /liman/i },
      { relation: "aims_for", value: "2028'de stüdyoyu devretmek istiyor", see: "hidden", mark: /devret|devred/i },
    ],
  },
} satisfies Record<string, Person>;

const read = (title: string, text: string): Page => ({ ok: true, title, text }) as Page;
export const JOB_AD = `Senior Backend Engineer
We are looking for somebody to join our payments team.
Requirements:
- Several years with Go
- Solid PostgreSQL
- Event streaming with Kafka
- Experience with Terraform
- Fluent English`;
/** What is at the addresses in the questions. Nothing is opened for real. */
export const PAGES: Record<string, Page> = {
  "https://x.com/ustam/status/1": read("Usta (@ustam) on X", "Kedi iskeleye çıkmış, üç saattir inmiyor. Şantiye durdu, herkes kediyi izliyor."),
  "https://blog.example/rounding": read("Why rounding breaks ledgers", "Most ledgers lose money one cent at a time. The article explains why amounts should be stored as integers and never be rounded in between."),
  "https://jobs.example/backend": read("Senior Backend Engineer", JOB_AD),
  "https://careers.example/role/12": { ok: false, why: "closed" } as Page,
  "https://x.com/birisi/status/2": { ok: false, why: "closed" } as Page,
};
