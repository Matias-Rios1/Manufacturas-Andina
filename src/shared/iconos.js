(function () {
  "use strict";
const paths = {
  logo: "M3 18V6l5 5 4-5 4 5 5-5v12m-9-3v3",
  home: "m3 10 9-7 9 7v9a2 2 0 0 1-2 2h-4v-7H9v7H5a2 2 0 0 1-2-2Z",
  orders:
    "M9 5H6a2 2 0 0 0-2 2v13a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V7a2 2 0 0 0-2-2h-3M9 3h6v4H9zM8 12h8m-8 4h6",
  equipment: "m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Zm0 9 8-4.5M12 12 4 7.5M12 12v9M8 5.2l8 4.6",
  alert:
    "M10.3 4.7a2 2 0 0 1 3.4 0l7.3 12.6a2 2 0 0 1-1.7 3H4.7a2 2 0 0 1-1.7-3L10.3 4.7ZM12 9v4m0 3h.01",
  plant: "M3 21V10l6-4v6l6-4v5h6v8H3Zm4-4h1m3 0h1m4 0h1M17 13V4h3l1 9",
  chevron: "m9 18 6-6-6-6",
  down: "m6 9 6 6 6-6",
  arrow: "M4 12h15m-6-6 6 6-6 6",
  back: "M20 12H5m6-6-6 6 6 6",
  plus: "M12 5v14M5 12h14",
  clock: "M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  check: "m5 12 4 4L19 6",
  checkCircle: "m8 12 3 3 5-6m5 3a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  tool: "M14.7 6.3 17 4a5 5 0 0 0-6.5 6.5l-6.8 6.8a2.1 2.1 0 0 0 3 3l6.8-6.8A5 5 0 0 0 20 7l-2.3 2.3-3-.6-.6-3Z",
  calendar:
    "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2-2v4m10-4v4M3 10h18",
  inbox: "M4 4h16l2 10v4a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-4L4 4Zm-2 10h6l2 3h4l2-3h6",
  inventory: "M4 9h16v11H4zM3 4h18v5H3zm7 9h4",
  delivery:
    "M3 6h12v11H3zm12 4h4l3 3v4h-7M7.5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm11 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
  qr: "M3 3h6v6H3zm12 0h6v6h-6zM3 15h6v6H3zm12 0h3v3h-3zm6 0v6h-6",
  chart: "M3 3v18h18M8 15v-4m5 4V6m5 9v-7",
  users:
    "M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m16 0v-2a4 4 0 0 0-2-3.5M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm3-3a4 4 0 0 1 0 7",
  search: "m20 20-4-4m2-5a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z",
  menu: "M4 6h16M4 12h16M4 18h16",
  close: "m6 6 12 12M18 6 6 18",
  logout: "M10 4H5v16h5m4-4 4-4-4-4m-5 4h9",
  wifi: "m3 3 18 18M8.4 8.4A16 16 0 0 1 22 11M2 11l2-1.4m2 4.4a10 10 0 0 1 4-2m4 0a10 10 0 0 1 4 2m-9 3a5 5 0 0 1 6 0m-3 4h.01",
  info: "M12 11v5m0-8h.01m9 4a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  filter: "M4 7h16M7 12h10m-7 5h4",
  dot: "M12 12h.01",
};

  window.mantto = window.mantto || {};
  window.mantto.icono = function (nombre) {
    const trazo = paths[nombre] || paths.equipment;
    return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + trazo + '"/></svg>';
  };
})();
