const PATHS = {
  chats: "M4 5h16v11H9l-5 4z", knowledge: "M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11", sharing: "M12 15V4M8 8l4-4 4 4M5 13v7h14v-7",
  activity: "M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", settings: "M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4",
  person: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20c0-4 3-6 7-6s7 2 7 6", bolt: "M13 3 5 13h6l-1 8 8-10h-6z", star: "M12 4l2.5 5 5.5.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.5-.8z", mail: "M4 6h16v12H4zM4 7l8 6 8-6", skills: "M12 4 3 9l9 5 9-5zM5 13l7 4 7-4",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4", clock: "M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", inbox: "M4 13h5l1 3h4l1-3h5M4 13l3-8h10l3 8v6H4z", key: "M16 4a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM12.5 11.5 4 20M7 17l2.5 2.5",
  plus: "M12 5v14M5 12h14", close: "M6 6l12 12M18 6 6 18", send: "M12 19V5M6 11l6-6 6 6", more: "M4 8h16M4 16h16", compose: "M12 5H5v14h14v-7M10 14l1-4 8-8 3 3-8 8z",
  open: "M14 4h6v6M20 4l-9 9M10 5H5v14h14v-5", copy: "M9 9h11v11H9zM5 15H4V4h11v1", check: "M5 12l5 5 9-10",
} as const;
export type IconName = keyof typeof PATHS;
export const Icon = ({ name }: { name: IconName }) => (
  <svg className="icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={PATHS[name]} /></svg>
);
export const StopIcon = () => <svg className="icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><rect x="7" y="7" width="10" height="10" rx="2" /></svg>;
