/**
 * What a personal graph is made of. The types follow published vocabularies, so that nobody starts from nothing and
 * the graph can be mapped to them later: schema.org Person, the W3C Organization Ontology (an organization and its
 * units), JSON Resume (its sections) and ESCO (languages apart from other skills). See ADR 0009.
 */
export const ENTITY_TYPES = {
  person: "a human being",
  organization: "a company, foundation, public body or programme that stands on its own",
  group: "a working group, committee, team, student club or community inside or beside an organization or school",
  school: "a university or another place of education",
  project: "something that was built or is being built, including products and repositories",
  publication: "an article, book, paper or talk recording",
  event: "a conference, meetup or competition",
  certification: "a certificate or licence",
  award: "a prize or recognition",
  language: "a language that people speak, like English. Never a programming language",
  programming_language: "a language for programs, like Java or SQL",
  technology: "a named product, tool, library, framework or platform, like Docker or React",
  standard: "a published specification or protocol, like OAuth 2.0 or HTTP",
  skill: "a topic, method or ability that is none of the above, like Zero Trust or team leadership",
} as const;
export type EntityType = keyof typeof ENTITY_TYPES;
export const CORE_ENTITY_TYPES = Object.keys(ENTITY_TYPES) as EntityType[];

/** From what to what. "text" stands for words without an entry of their own. */
export const RELATIONS = {
  headline: "person → text", description: "anything → text", located_in: "anything → text", link: "anything → text, an address",
  works_at: "person → organization", studied_at: "person → school", member_of: "person → group or organization", volunteered_at: "person → organization or group",
  part_of: "group → organization or school, project → organization, school or group", holds: "person → certification", received: "person → award", spoke_at: "person → event", took_part_in: "person → event: a competition or conference they entered or attended. Its result or their role goes into the value", organized: "person → event",
  knows: "person → skill, technology, standard or programming_language", speaks: "person → language",
  built: "person → project", contributed_to: "person → project, group or standard", wrote: "person → publication",
  uses: "project → technology, standard, programming_language or skill", covers: "publication → skill, technology, standard or programming_language",
  interested_in: "person → skill, or anything else with a name: a hobby, a sport, a subject they enjoy", supports: "person → organization or group: a sports team they follow, or a cause",
  runs: "person → project or group: a page, channel, podcast, blog or community they keep up", comes_from: "person → text, the town or region they are from. Not where they live now",
  prefers: "person → text: how they like to work or communicate, or what matters to them", aims_for: "person → text: something they want to learn or reach",
} as const;
export type Relation = keyof typeof RELATIONS;
export const CORE_RELATIONS = Object.keys(RELATIONS) as Relation[];

/** Types a model or a person easily takes for one another. The same name within one of these means the same thing. */
export const FAMILIES: readonly (readonly EntityType[])[] = [
  ["skill", "technology", "standard", "programming_language"],
  ["organization", "group", "school"],
];
export const familyOf = (type: string): readonly string[] => FAMILIES.find((f) => (f as readonly string[]).includes(type)) ?? [type];

/** The common ones from GitHub's Linguist, in lower case. They need no model to be told apart. */
const PROGRAMMING = new Set(("ada assembly bash c c# c++ clojure cobol coffeescript crystal css cuda d dart elixir elm erlang f# fortran gdscript glsl go golang graphql groovy haskell haxe hcl html java javascript "
  + "json julia jupyter kotlin less lisp lua makefile matlab mdx nim nix objective-c ocaml pascal perl php plpgsql pl/sql powershell prolog python r racket ruby rust sass scala scheme scss shell solidity sql svelte swift "
  + "t-sql tcl typescript vala vb.net verilog vhdl vue wgsl xslt zig").split(" "));

/** Corrects what follows from the relation or the name, whatever the model called it. */
export function fitType(type: string, name: string, relation: string): string {
  if (relation === "speaks") return "language";
  if (relation === "studied_at" && type === "organization") return "school";
  if ((type === "language" || type === "skill" || type === "technology") && PROGRAMMING.has(name.trim().toLowerCase())) return "programming_language";
  if (type === "organization" && GROUP.test(name)) return "group";
  return type;
}
const GROUP = /\b(working|community|interest|study|user) group\b|\b(sub)?committee\b|\btask force\b|çalışma grubu|komite/i;
