const PATHS = {
  chats: "M4 5h16v11H9l-5 4z", knowledge: "M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11", sharing: "M12 15V4M8 8l4-4 4 4M5 13v7h14v-7",
  activity: "M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", settings: "M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4",
  person: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20c0-4 3-6 7-6s7 2 7 6", bolt: "M13 3 5 13h6l-1 8 8-10h-6z", star: "M12 4l2.5 5 5.5.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.5-.8z", mail: "M4 6h16v12H4zM4 7l8 6 8-6", skills: "M12 4 3 9l9 5 9-5zM5 13l7 4 7-4",
  today: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4", clock: "M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", inbox: "M4 13h5l1 3h4l1-3h5M4 13l3-8h10l3 8v6H4z", key: "M16 4a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM12.5 11.5 4 20M7 17l2.5 2.5",
  mailOpen: "M4 10l8-6 8 6v9H4zM4 10l8 6 8-6",
  clip: "M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L14.5 7", chevron: "M9 6l6 6-6 6", plus: "M12 5v14M5 12h14", close: "M6 6l12 12M18 6 6 18", send: "M12 19V5M6 11l6-6 6 6", more: "M4 8h16M4 16h16", compose: "M12 5H5v14h14v-7M10 14l1-4 8-8 3 3-8 8z",
  organization: "M5 20V5h9v15M14 10h5v10M3 20h18M8 9h3M8 13h3M8 17h3", project: "M4 7l8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10", publication: "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6", certification: "M12 14a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM9 13.5l-1 7 4-2 4 2-1-7", language: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18", group: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19c0-3 2.5-5 6-5s6 2 6 5M16 5.5a3 3 0 0 1 0 5.5M17.5 14.3c2.2.6 3.5 2.3 3.5 4.7", school: "M12 5 2 10l10 5 10-5zM6 12v5c3 3 9 3 12 0M22 10v5", technology: "M8 8h8v8H8zM5 5h14v14H5zM9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3",
  standard: "M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6zM9 12l2 2 4-4", code: "M9 7l-5 5 5 5M15 7l5 5-5 5", partly: "M12 4a8 8 0 1 0 0 16zM12 4a8 8 0 0 1 0 16", ask: "M9 9a3 3 0 1 1 4.5 2.6c-1 .6-1.5 1.1-1.5 2.4M12 17.5v.01", trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v5M14 11v5", tag: "M4 4h8l8 8-8 8-8-8zM8 8h.01",
  open: "M14 4h6v6M20 4l-9 9M10 5H5v14h14v-5", copy: "M9 9h11v11H9zM5 15H4V4h11v1", check: "M5 12l5 5 9-10",
} as const;
export type IconName = keyof typeof PATHS;
export const Icon = ({ name }: { name: IconName }) => (
  <svg className="icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={PATHS[name]} /></svg>
);
export const StopIcon = () => <svg className="icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><rect x="7" y="7" width="10" height="10" rx="2" /></svg>;
