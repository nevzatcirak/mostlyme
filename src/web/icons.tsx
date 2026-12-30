const PATHS = {
  chats: "M4 5h16v11H9l-5 4z", knowledge: "M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11", sharing: "M12 15V4M8 8l4-4 4 4M5 13v7h14v-7",
  activity: "M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", settings: "M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4",
  plus: "M12 5v14M5 12h14", close: "M6 6l12 12M18 6 6 18", send: "M12 19V5M6 11l6-6 6 6", more: "M4 8h16M4 16h16", compose: "M12 5H5v14h14v-7M10 14l1-4 8-8 3 3-8 8z",
  open: "M14 4h6v6M20 4l-9 9M10 5H5v14h14v-5", copy: "M9 9h11v11H9zM5 15H4V4h11v1", check: "M5 12l5 5 9-10",
} as const;
export const Icon = ({ name }: { name: keyof typeof PATHS }) => (
  <svg className="icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={PATHS[name]} /></svg>
);
export const StopIcon = () => <svg className="icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><rect x="7" y="7" width="10" height="10" rx="2" /></svg>;
