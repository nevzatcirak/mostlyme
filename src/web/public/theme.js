// Runs before the page is drawn, so a chosen theme does not flash. Without a choice the device decides, and light is the fallback.
try {
  var theme = localStorage.getItem("mostlyme-theme");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
} catch (e) {}
