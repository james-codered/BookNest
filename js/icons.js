// Icons: Lucide (https://lucide.dev), ISC License. Extended with BookNest 2.0 dimensional SVG illustrations.
const PATHS = {
 "home": "<path d=\"M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8\"/><path d=\"M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z\"/>",
 "library": "<path d=\"m16 6 4 14\"/><path d=\"M12 6v14\"/><path d=\"M8 8v12\"/><path d=\"M4 4v16\"/>",
 "book-open": "<path d=\"M12 7v14\"/><path d=\"M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z\"/>",
 "plan": "<path d=\"M8 2v4\"/><path d=\"M16 2v4\"/><rect width=\"18\" height=\"18\" x=\"3\" y=\"4\" rx=\"2\"/><path d=\"M3 10h18\"/><path d=\"m9 16 2 2 4-4\"/>",
 "journal": "<path d=\"M12 20h9\"/><path d=\"M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z\"/>",
 "insights": "<path d=\"M3 3v16a2 2 0 0 0 2 2h16\"/><path d=\"M18 17V9\"/><path d=\"M13 17V5\"/><path d=\"M8 17v-3\"/>",
 "plus": "<path d=\"M5 12h14\"/><path d=\"M12 5v14\"/>",
 "search": "<circle cx=\"11\" cy=\"11\" r=\"8\"/><path d=\"m21 21-4.3-4.3\"/>",
 "x": "<path d=\"M18 6 6 18\"/><path d=\"m6 6 12 12\"/>",
 "chevron-left": "<path d=\"m15 18-6-6 6-6\"/>",
 "chevron-right": "<path d=\"m9 18 6-6-6-6\"/>",
 "chevron-down": "<path d=\"m6 9 6 6 6-6\"/>",
 "chevron-up": "<path d=\"m18 15-6-6-6 6\"/>",
 "bookmark": "<path d=\"m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z\"/>",
 "bookmark-plus": "<path d=\"m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z\"/><line x1=\"12\" x2=\"12\" y1=\"7\" y2=\"13\"/><line x1=\"15\" x2=\"9\" y1=\"10\" y2=\"10\"/>",
 "type": "<path d=\"M21 14h-5\"/><path d=\"M16 16v-3.5a2.5 2.5 0 0 1 5 0V16\"/><path d=\"M4.5 13h6\"/><path d=\"m3 16 4.5-9 4.5 9\"/>",
 "list": "<path d=\"M3 12h.01\"/><path d=\"M3 18h.01\"/><path d=\"M3 6h.01\"/><path d=\"M8 12h13\"/><path d=\"M8 18h13\"/><path d=\"M8 6h13\"/>",
 "note": "<path d=\"M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8Z\"/><path d=\"M15 3v4a2 2 0 0 0 2 2h4\"/>",
 "highlighter": "<path d=\"m9 11-6 6v3h9l3-3\"/><path d=\"m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4\"/>",
 "maximize": "<path d=\"M8 3H5a2 2 0 0 0-2 2v3\"/><path d=\"M21 8V5a2 2 0 0 0-2-2h-3\"/><path d=\"M3 16v3a2 2 0 0 0 2 2h3\"/><path d=\"M16 21h3a2 2 0 0 0 2-2v-3\"/>",
 "minimize": "<path d=\"M8 3v3a2 2 0 0 1-2 2H3\"/><path d=\"M21 8h-3a2 2 0 0 1-2-2V3\"/><path d=\"M3 16h3a2 2 0 0 1 2 2v3\"/><path d=\"M16 21v-3a2 2 0 0 1 2-2h3\"/>",
 "play": "<polygon points=\"6 3 20 12 6 21 6 3\"/>",
 "pause": "<rect x=\"14\" y=\"4\" width=\"4\" height=\"16\" rx=\"1\"/><rect x=\"6\" y=\"4\" width=\"4\" height=\"16\" rx=\"1\"/>",
 "stop": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/>",
 "check": "<path d=\"M20 6 9 17l-5-5\"/>",
 "trash": "<path d=\"M3 6h18\"/><path d=\"M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6\"/><path d=\"M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2\"/><line x1=\"10\" x2=\"10\" y1=\"11\" y2=\"17\"/><line x1=\"14\" x2=\"14\" y1=\"11\" y2=\"17\"/>",
 "pencil": "<path d=\"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z\"/><path d=\"m15 5 4 4\"/>",
 "upload": "<path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"/><polyline points=\"17 8 12 3 7 8\"/><line x1=\"12\" x2=\"12\" y1=\"3\" y2=\"15\"/>",
 "download": "<path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"/><polyline points=\"7 10 12 15 17 10\"/><line x1=\"12\" x2=\"12\" y1=\"15\" y2=\"3\"/>",
 "user": "<circle cx=\"12\" cy=\"8\" r=\"5\"/><path d=\"M20 21a8 8 0 0 0-16 0\"/>",
 "moon": "<path d=\"M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z\"/>",
 "sun": "<circle cx=\"12\" cy=\"12\" r=\"4\"/><path d=\"M12 2v2\"/><path d=\"M12 20v2\"/><path d=\"m4.93 4.93 1.41 1.41\"/><path d=\"m17.66 17.66 1.41 1.41\"/><path d=\"M2 12h2\"/><path d=\"M20 12h2\"/><path d=\"m6.34 17.66-1.41 1.41\"/><path d=\"m19.07 4.93-1.41 1.41\"/>",
 "info": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 16v-4\"/><path d=\"M12 8h.01\"/>",
 "image": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\" ry=\"2\"/><circle cx=\"9\" cy=\"9\" r=\"2\"/><path d=\"m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21\"/>",
 "clock": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><polyline points=\"12 6 12 12 16 14\"/>",
 "timer": "<line x1=\"10\" x2=\"14\" y1=\"2\" y2=\"2\"/><line x1=\"12\" x2=\"15\" y1=\"14\" y2=\"11\"/><circle cx=\"12\" cy=\"14\" r=\"8\"/>",
 "flame": "<path d=\"M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z\"/>",
 "more": "<circle cx=\"12\" cy=\"12\" r=\"1\"/><circle cx=\"19\" cy=\"12\" r=\"1\"/><circle cx=\"5\" cy=\"12\" r=\"1\"/>",
 "arrow-left": "<path d=\"m12 19-7-7 7-7\"/><path d=\"M19 12H5\"/>",
 "arrow-right": "<path d=\"M5 12h14\"/><path d=\"m12 5 7 7-7 7\"/>",
 "zoom-in": "<circle cx=\"11\" cy=\"11\" r=\"8\"/><line x1=\"21\" x2=\"16.65\" y1=\"21\" y2=\"16.65\"/><line x1=\"11\" x2=\"11\" y1=\"8\" y2=\"14\"/><line x1=\"8\" x2=\"14\" y1=\"11\" y2=\"11\"/>",
 "zoom-out": "<circle cx=\"11\" cy=\"11\" r=\"8\"/><line x1=\"21\" x2=\"16.65\" y1=\"21\" y2=\"16.65\"/><line x1=\"8\" x2=\"14\" y1=\"11\" y2=\"11\"/>",
 "file-text": "<path d=\"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z\"/><path d=\"M14 2v4a2 2 0 0 0 2 2h4\"/><path d=\"M10 9H8\"/><path d=\"M16 13H8\"/><path d=\"M16 17H8\"/>",
 "book": "<path d=\"M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20\"/>",
 "refresh": "<path d=\"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8\"/><path d=\"M21 3v5h-5\"/><path d=\"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16\"/><path d=\"M8 16H3v5\"/>",
 "alert": "<path d=\"m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3\"/><path d=\"M12 9v4\"/><path d=\"M12 17h.01\"/>",
 "undo": "<path d=\"M9 14 4 9l5-5\"/><path d=\"M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11\"/>",
 "copy": "<rect width=\"14\" height=\"14\" x=\"8\" y=\"8\" rx=\"2\" ry=\"2\"/><path d=\"M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2\"/>",
 "quote": "<path d=\"M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z\"/><path d=\"M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z\"/>",
 "notebook-pen": "<path d=\"M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4\"/><path d=\"M2 6h4\"/><path d=\"M2 10h4\"/><path d=\"M2 14h4\"/><path d=\"M2 18h4\"/><path d=\"M21.378 5.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z\"/>",
 "help": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3\"/><path d=\"M12 17h.01\"/>",
 "lightbulb": "<path d=\"M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5\"/><path d=\"M9 18h6\"/><path d=\"M10 22h4\"/>",
 "settings": "<path d=\"M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>",
 "sliders": "<line x1=\"21\" x2=\"14\" y1=\"4\" y2=\"4\"/><line x1=\"10\" x2=\"3\" y1=\"4\" y2=\"4\"/><line x1=\"21\" x2=\"12\" y1=\"12\" y2=\"12\"/><line x1=\"8\" x2=\"3\" y1=\"12\" y2=\"12\"/><line x1=\"21\" x2=\"16\" y1=\"20\" y2=\"20\"/><line x1=\"12\" x2=\"3\" y1=\"20\" y2=\"20\"/><line x1=\"14\" x2=\"14\" y1=\"2\" y2=\"6\"/><line x1=\"8\" x2=\"8\" y1=\"10\" y2=\"14\"/><line x1=\"16\" x2=\"16\" y1=\"18\" y2=\"22\"/>",
 "target": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><circle cx=\"12\" cy=\"12\" r=\"6\"/><circle cx=\"12\" cy=\"12\" r=\"2\"/>",
 "repeat": "<path d=\"m17 2 4 4-4 4\"/><path d=\"M3 11v-1a4 4 0 0 1 4-4h14\"/><path d=\"m7 22-4-4 4-4\"/><path d=\"M21 13v1a4 4 0 0 1-4 4H3\"/>",
 "calendar": "<path d=\"M8 2v4\"/><path d=\"M16 2v4\"/><rect width=\"18\" height=\"18\" x=\"3\" y=\"4\" rx=\"2\"/><path d=\"M3 10h18\"/>",
 "eye": "<path d=\"M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>",
 "file-up": "<path d=\"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z\"/><path d=\"M14 2v4a2 2 0 0 0 2 2h4\"/><path d=\"M12 12v6\"/><path d=\"m15 15-3-3-3 3\"/>",
 "bell": "<path d=\"M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9\"/><path d=\"M10.3 21a1.94 1.94 0 0 0 3.4 0\"/>",
 "hard-drive": "<line x1=\"22\" x2=\"2\" y1=\"12\" y2=\"12\"/><path d=\"M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z\"/><line x1=\"6\" x2=\"6.01\" y1=\"16\" y2=\"16\"/><line x1=\"10\" x2=\"10.01\" y1=\"16\" y2=\"16\"/>",
 "shield-check": "<path d=\"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z\"/><path d=\"m9 12 2 2 4-4\"/>",
 "list-checks": "<path d=\"m3 17 2 2 4-4\"/><path d=\"m3 7 2 2 4-4\"/><path d=\"M13 6h8\"/><path d=\"M13 12h8\"/><path d=\"M13 18h8\"/>",
 "circle-check": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"m9 12 2 2 4-4\"/>",
 "feather": "<path d=\"M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z\"/><path d=\"M16 8 2 22\"/><path d=\"M17.5 15H9\"/>",
 "leaf": "<path d=\"M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z\"/><path d=\"M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12\"/>",
 "book-check": "<path d=\"M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20\"/><path d=\"m9 9.5 2 2 4-4\"/>",
 "layers": "<path d=\"m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z\"/><path d=\"m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65\"/><path d=\"m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65\"/>",
 "book-marked": "<path d=\"M10 2v8l3-3 3 3V2\"/><path d=\"M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20\"/>",
 "mic": "<path d=\"M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z\"/><path d=\"M19 10v2a7 7 0 0 1-14 0v-2\"/><line x1=\"12\" x2=\"12\" y1=\"19\" y2=\"22\"/>",
 "volume-2": "<path d=\"M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z\"/><path d=\"M16 9a5 5 0 0 1 0 6\"/><path d=\"M19.364 18.364a9 9 0 0 0 0-12.728\"/>",
 "music": "<path d=\"M9 18V5l12-2v13\"/><circle cx=\"6\" cy=\"18\" r=\"3\"/><circle cx=\"18\" cy=\"16\" r=\"3\"/>",
 "sparkles": "<path d=\"M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z\"/><path d=\"M20 3v4\"/><path d=\"M22 5h-4\"/>",
 "compass": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><polygon points=\"16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76\"/>",
 "send": "<path d=\"M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z\"/><path d=\"m21.854 2.147-10.94 10.939\"/>",
 "external-link": "<path d=\"M15 3h6v6\"/><path d=\"M10 14 21 3\"/><path d=\"M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6\"/>",
 "message": "<path d=\"M7.9 20A9 9 0 1 0 4 16.1L2 22Z\"/>",
 "wifi-off": "<path d=\"M12 20h.01\"/><path d=\"M8.5 16.429a5 5 0 0 1 7 0\"/><path d=\"M5 12.859a10 10 0 0 1 5.17-2.69\"/><path d=\"M19 12.859a10 10 0 0 0-2.007-1.523\"/><path d=\"M2 8.82a15 15 0 0 1 4.177-2.643\"/><path d=\"M22 8.82a15 15 0 0 0-11.288-3.764\"/><path d=\"m2 2 20 20\"/>",
};

const TAB_FILLS = {
  home: '<path class="tab-fill" d="M5 10.5 12 4.5l7 6V20a1 1 0 0 1-1 1h-3v-7H9v7H6a1 1 0 0 1-1-1z"/>',
  library: '<rect class="tab-fill" x="4" y="4" width="4" height="16" rx="1"/><rect class="tab-fill" x="12" y="6" width="4" height="14" rx="1" opacity=".55"/>',
  plan: '<rect class="tab-fill" x="3" y="4" width="18" height="18" rx="2"/>',
  journal: '<path class="tab-fill" d="M16.4 3.6a1 1 0 0 1 3 3L7.4 18.6l-3.7.8.8-3.7z"/>',
  insights: '<rect class="tab-fill" x="11" y="5" width="4" height="12" rx="1"/><rect class="tab-fill" x="16" y="9" width="4" height="8" rx="1" opacity=".6"/>',
};

let uidCounter = 0;
const nextUid = (prefix = 'bn') => `${prefix}${++uidCounter}`;

/** Inline SVG string for a named icon. Colour comes from currentColor. */
export function icon(name, size = 20, cls = '') {
  const p = PATHS[name];
  if (!p) { console.warn('[icons] unknown icon', name); return ''; }
  return '<svg class="icon ' + cls + '" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + p + '</svg>';
}

/** Duotone architectural tab bar mark; active state reveals subtle champagne tint fill. */
export function tabIcon(name, size = 22) {
  const p = PATHS[name];
  if (!p) return '';
  const f = TAB_FILLS[name] || '';
  return '<svg class="icon tab-icon" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + f + p + '</svg>';
}

/** BookNest dimensional hardcover open-book mark with ivory curved pages & champagne ribbon. */
export function logoMark(size = 24, cls = '') {
  const id = nextUid('lm');
  return '<svg class="logo-mark ' + cls + '" width="' + size + '" height="' + size + '" viewBox="0 0 36 36" aria-hidden="true" focusable="false">' +
    '<defs>' +
    '<linearGradient id="' + id + 'c" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3E3228"/><stop offset="1" stop-color="#1E1813"/></linearGradient>' +
    '<linearGradient id="' + id + 'pl" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#DFD6C6"/><stop offset="0.72" stop-color="#F6F1E6"/><stop offset="1" stop-color="#CFC3AE"/></linearGradient>' +
    '<linearGradient id="' + id + 'pr" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#C8B9A0"/><stop offset="0.28" stop-color="#EFE8D9"/><stop offset="1" stop-color="#DFD5C3"/></linearGradient>' +
    '<linearGradient id="' + id + 'g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#EAD09C"/><stop offset="0.55" stop-color="#C9A96E"/><stop offset="1" stop-color="#9A7B43"/></linearGradient>' +
    '</defs>' +
    '<ellipse cx="18" cy="30.5" rx="13" ry="2.2" fill="#000" opacity=".28"/>' +
    '<path d="M4.5 11.2c4.4-.7 9.4-.2 13.5 2.4 4.1-2.6 9.1-3.1 13.5-2.4V27.6c-4.5-.7-9.4-.2-13.5 2.1-4.1-2.3-9-2.8-13.5-2.1z" fill="url(#' + id + 'c)" stroke="#C9A96E" stroke-opacity=".35" stroke-width=".6"/>' +
    '<path class="bn-page-l" d="M6.4 9.6c4.2-.6 8.3.1 11.6 2.5v15.4c-3.3-2.1-7.4-2.7-11.6-2.1z" fill="url(#' + id + 'pl)"/>' +
    '<path class="bn-page-r" d="M29.6 9.6c-4.2-.6-8.3.1-11.6 2.5v15.4c3.3-2.1 7.4-2.7 11.6-2.1z" fill="url(#' + id + 'pr)"/>' +
    '<path d="M18 12.1v15.4" stroke="#9B8A72" stroke-opacity=".48" stroke-width=".8"/>' +
    '<path d="M9 14.5c2.4-.2 4.6.2 6.5 1.1M9 18.2c2.4-.2 4.6.2 6.5 1.1M9 21.8c2.2-.2 4.1.1 5.8.9" stroke="#8C7B65" stroke-opacity=".28" stroke-width=".9" stroke-linecap="round"/>' +
    '<path d="M27 14.5c-2.4-.2-4.6.2-6.5 1.1M27 18.2c-2.4-.2-4.6.2-6.5 1.1" stroke="#8C7B65" stroke-opacity=".22" stroke-width=".9" stroke-linecap="round"/>' +
    '<path d="M16.1 4.2h3.8v12.8L18 15.1l-1.9 1.9z" fill="url(#' + id + 'g)"/>' +
    '</svg>';
}

/** Dimensional living SVG art assets for hero accents, notifications, AI Studio, and empty states. */
export function artIcon(name, size = 44, cls = '') {
  const id = nextUid('ai');
  const wrap = (vb, inner, extraCls = '') =>
    `<svg class="art-icon art-icon--${name} ${extraCls} ${cls}" width="${size}" height="${size}" viewBox="${vb}" fill="none" aria-hidden="true" focusable="false">${inner}</svg>`;

  switch (name) {
    case 'book-3d':
      return wrap('0 0 64 64', `
        <defs>
          <linearGradient id="${id}a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4A3C2F"/><stop offset="1" stop-color="#1E1813"/></linearGradient>
          <linearGradient id="${id}b" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#DDD2BE"/><stop offset="0.7" stop-color="#F8F3E8"/><stop offset="1" stop-color="#C8B79E"/></linearGradient>
          <linearGradient id="${id}c" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#C3B298"/><stop offset="0.3" stop-color="#EFE8D9"/><stop offset="1" stop-color="#DDD2BE"/></linearGradient>
          <linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F2DBA8"/><stop offset="0.55" stop-color="#C9A96E"/><stop offset="1" stop-color="#8E6F38"/></linearGradient>
        </defs>
        <ellipse cx="32" cy="54" rx="22" ry="4" fill="#000" opacity=".28"/>
        <path d="M6 21c8-1.4 18-.5 26 4.5C40 20.5 50 19.6 58 21v28c-8-1.4-18-.5-26 3.5-8-4-18-4.9-26-3.5z" fill="url(#${id}a)" stroke="#C9A96E" stroke-opacity=".42" stroke-width="1"/>
        <path class="bn-page-l" d="M10 17.5c7.5-1.1 15.2.3 22 4.8V49c-6.8-3.8-14.5-4.9-22-3.9z" fill="url(#${id}b)"/>
        <path class="bn-page-r" d="M54 17.5c-7.5-1.1-15.2.3-22 4.8V49c6.8-3.8 14.5-4.9 22-3.9z" fill="url(#${id}c)"/>
        <path d="M32 22.3V49" stroke="#8C7A61" stroke-opacity=".55" stroke-width="1.2"/>
        <path d="M15 26c4.5-.4 8.5.4 12.2 2M15 32.5c4.5-.4 8.5.4 12.2 2M15 39c3.8-.3 7.3.2 10.5 1.5" stroke="#8E7D67" stroke-opacity=".35" stroke-width="1.4" stroke-linecap="round"/>
        <path d="M49 26c-4.5-.4-8.5.4-12.2 2M49 32.5c-4.5-.4-8.5.4-12.2 2M49 39c-3.8-.3-7.3.2-10.5 1.5" stroke="#8E7D67" stroke-opacity=".28" stroke-width="1.4" stroke-linecap="round"/>
        <path d="M28.6 8h6.8v22.5L32 27.3l-3.4 3.2z" fill="url(#${id}g)"/>
      `);

    case 'bell-3d':
      return wrap('0 0 64 64', `
        <defs>
          <radialGradient id="${id}b" cx="36%" cy="28%" r="72%"><stop offset="0" stop-color="#F7E4BA"/><stop offset="0.38" stop-color="#D4B374"/><stop offset="0.78" stop-color="#9A783C"/><stop offset="1" stop-color="#6B5022"/></radialGradient>
          <linearGradient id="${id}r" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#7D5E29"/><stop offset="0.48" stop-color="#F2DAAB"/><stop offset="1" stop-color="#8A6932"/></linearGradient>
          <radialGradient id="${id}c" cx="40%" cy="35%" r="65%"><stop offset="0" stop-color="#FCECC6"/><stop offset="1" stop-color="#8D6A2E"/></radialGradient>
        </defs>
        <ellipse cx="32" cy="56" rx="14" ry="3" fill="#000" opacity=".25"/>
        <g class="bell-body">
          <path d="M12 24c-2 4-2 8.5 0 12.5" stroke="#C9A96E" stroke-opacity=".55" stroke-width="1.8" stroke-linecap="round" class="bell-wave"/>
          <path d="M52 24c2 4 2 8.5 0 12.5" stroke="#C9A96E" stroke-opacity=".55" stroke-width="1.8" stroke-linecap="round" class="bell-wave"/>
          <circle cx="32" cy="11" r="3.4" stroke="url(#${id}r)" stroke-width="2.2" fill="none"/>
          <circle class="bell-clapper" cx="32" cy="49.5" r="5" fill="url(#${id}c)"/>
          <path d="M32 13.5c-9.8 0-15.6 6.8-15.6 17.5 0 7.5-2.6 11.4-4.8 14-.8.9-.1 2.4 1.1 2.4h38.6c1.2 0 1.9-1.5 1.1-2.4-2.2-2.6-4.8-6.5-4.8-14 0-10.7-5.8-17.5-15.6-17.5z" fill="url(#${id}b)"/>
          <path d="M23.5 22c-1.8 3-2.5 7.2-2.5 12" stroke="#FFF8E5" stroke-opacity=".42" stroke-width="2.4" stroke-linecap="round"/>
          <rect x="10.8" y="44.2" width="42.4" height="3.6" rx="1.8" fill="url(#${id}r)"/>
        </g>
      `);

    case 'flame-3d':
      return wrap('0 0 64 64', `
        <defs>
          <radialGradient id="${id}o" cx="50%" cy="66%" r="58%"><stop offset="0" stop-color="#FFD07A"/><stop offset="0.55" stop-color="#D98A3C"/><stop offset="1" stop-color="#8C3E1C"/></radialGradient>
          <radialGradient id="${id}i" cx="50%" cy="72%" r="52%"><stop offset="0" stop-color="#FFF9E6"/><stop offset="0.7" stop-color="#F6C86E"/><stop offset="1" stop-color="#D98A3C" stop-opacity="0"/></radialGradient>
        </defs>
        <ellipse cx="32" cy="56" rx="13" ry="3" fill="#000" opacity=".24"/>
        <circle cx="32" cy="36" r="22" fill="#D99B4E" opacity=".1"/>
        <path class="flame-tongue" d="M32 7c3.5 9 13 13 15 24 2 11.5-5.5 21-15 21S15 42.5 17 31c1.2-6.5 4.2-10 6.5-13 .2 4 1.6 6.2 3 7.2C26.5 18 28.5 12 32 7z" fill="url(#${id}o)"/>
        <path class="flame-core" d="M32 23c2 5.5 7 8 7.6 15.2.5 6-3 10.8-7.6 10.8s-8.1-4.8-7.6-10.8C25 31 30 28.5 32 23z" fill="url(#${id}i)"/>
      `);

    case 'trophy-3d':
      return wrap('0 0 64 64', `
        <defs>
          <linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F7E4B6"/><stop offset="0.45" stop-color="#C9A96E"/><stop offset="1" stop-color="#87662E"/></linearGradient>
          <linearGradient id="${id}m" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2B231A"/><stop offset="1" stop-color="#17130F"/></linearGradient>
        </defs>
        <ellipse cx="32" cy="56" rx="16" ry="3" fill="#000" opacity=".28"/>
        <path d="M24 8h16l-2.8 18h-10.4z" fill="url(#${id}g)" opacity=".88"/>
        <path d="M27.5 8h9l-1.8 18h-5.4z" fill="#6E4E2E" opacity=".55"/>
        <circle cx="32" cy="36" r="17.5" fill="url(#${id}g)"/>
        <circle cx="32" cy="36" r="13.2" fill="url(#${id}m)" stroke="#F2DAAB" stroke-opacity=".45" stroke-width="1"/>
        <path d="M32 26.8l2.7 5.6 6.2.9-4.5 4.3 1.1 6.1L32 40.8l-5.5 2.9 1.1-6.1-4.5-4.3 6.2-.9z" fill="url(#${id}g)"/>
        <circle cx="24" cy="27" r="2" fill="#FFF7DF" opacity=".55"/>
      `);

    case 'calendar-3d':
      return wrap('0 0 64 64', `
        <defs>
          <linearGradient id="${id}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#262320"/><stop offset="1" stop-color="#151412"/></linearGradient>
          <linearGradient id="${id}h" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#A68246"/><stop offset="0.5" stop-color="#E6CA92"/><stop offset="1" stop-color="#9A763B"/></linearGradient>
        </defs>
        <ellipse cx="32" cy="55" rx="20" ry="3.2" fill="#000" opacity=".26"/>
        <rect x="11" y="15" width="42" height="37" rx="7" fill="url(#${id}b)" stroke="#C9A96E" stroke-opacity=".35" stroke-width="1.2"/>
        <path d="M11 22a7 7 0 0 1 7-7h28a7 7 0 0 1 7 7v5H11z" fill="url(#${id}h)"/>
        <rect x="20" y="9" width="4.5" height="10" rx="2.2" fill="#F2E7D2" stroke="#8C6D38" stroke-width=".8"/>
        <rect x="39.5" y="9" width="4.5" height="10" rx="2.2" fill="#F2E7D2" stroke="#8C6D38" stroke-width=".8"/>
        <circle cx="23" cy="36" r="2.8" fill="#C9A96E" opacity=".32"/>
        <circle cx="32" cy="36" r="2.8" fill="#C9A96E"/>
        <circle cx="41" cy="36" r="2.8" fill="#C9A96E" opacity=".32"/>
        <circle cx="23" cy="44" r="2.8" fill="#C9A96E" opacity=".2"/>
        <circle cx="32" cy="44" r="2.8" fill="#C9A96E" opacity=".32"/>
        <circle cx="41" cy="44" r="2.8" fill="#C9A96E" opacity=".55"/>
      `);

    case 'studio-3d':
      return wrap('0 0 64 64', `
        <defs>
          <linearGradient id="${id}p1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2D2824"/><stop offset="1" stop-color="#191614"/></linearGradient>
          <linearGradient id="${id}p2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F6F0E4"/><stop offset="1" stop-color="#D7CBB6"/></linearGradient>
          <linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F8E7BE"/><stop offset="1" stop-color="#B9904B"/></linearGradient>
        </defs>
        <rect x="10" y="18" width="38" height="32" rx="5" transform="rotate(-8 29 34)" fill="url(#${id}p1)" stroke="#C9A96E" stroke-opacity=".35" stroke-width="1"/>
        <rect x="15" y="16" width="38" height="32" rx="5" transform="rotate(4 34 32)" fill="url(#${id}p2)" stroke="#A79476" stroke-width=".7"/>
        <path d="M23 27h16M23 33h11M23 39h14" stroke="#6F604D" stroke-opacity=".45" stroke-width="2" stroke-linecap="round"/>
        <path d="M47 10c.7 4.3 2.7 6.3 7 7-4.3.7-6.3 2.7-7 7-.7-4.3-2.7-6.3-7-7 4.3-.7 6.3-2.7 7-7z" fill="url(#${id}g)"/>
      `);

    case 'ask-3d':
      return wrap('0 0 64 64', `
        <defs>
          <linearGradient id="${id}b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2E2620"/><stop offset="1" stop-color="#171412"/></linearGradient>
          <linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F6E3B6"/><stop offset="1" stop-color="#B88E49"/></linearGradient>
        </defs>
        <ellipse cx="32" cy="55" rx="18" ry="3" fill="#000" opacity=".25"/>
        <path d="M12 18a6 6 0 0 1 6-6h28a6 6 0 0 1 6 6v19a6 6 0 0 1-6 6H29l-10 8v-8h-1a6 6 0 0 1-6-6z" fill="url(#${id}b)" stroke="#C9A96E" stroke-opacity=".5" stroke-width="1.2"/>
        <path d="M22 25h20M22 32h13" stroke="#E8DFCE" stroke-opacity=".75" stroke-width="2.2" stroke-linecap="round"/>
        <circle cx="46" cy="14" r="7" fill="url(#${id}g)"/>
        <path d="M46 10.2c.4 2.1 1.4 3.1 3.5 3.5-2.1.4-3.1 1.4-3.5 3.5-.4-2.1-1.4-3.1-3.5-3.5 2.1-.4 3.1-1.4 3.5-3.5z" fill="#1C1712"/>
      `);

    case 'insight-3d':
    case 'chart-3d':
      return wrap('0 0 64 64', `
        <defs>
          <linearGradient id="${id}a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4B433B"/><stop offset="1" stop-color="#231F1B"/></linearGradient>
          <linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F2DAAB"/><stop offset="1" stop-color="#A88242"/></linearGradient>
        </defs>
        <path d="M9 50h46" stroke="#C9A96E" stroke-opacity=".45" stroke-width="2" stroke-linecap="round"/>
        <rect x="13" y="34" width="8" height="16" rx="2" fill="url(#${id}a)"/>
        <rect x="24" y="25" width="8" height="25" rx="2" fill="url(#${id}a)"/>
        <rect x="35" y="30" width="8" height="20" rx="2" fill="url(#${id}a)"/>
        <rect x="46" y="16" width="8" height="34" rx="2" fill="url(#${id}g)"/>
        <path d="M15 28l12-10 11 6 12-14" stroke="#F4DFB0" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="50" cy="10" r="3" fill="#FFF3D4"/>
      `);

    case 'check-3d':
      return wrap('0 0 64 64', `
        <defs>
          <radialGradient id="${id}g" cx="35%" cy="30%" r="72%"><stop offset="0" stop-color="#F8E7BE"/><stop offset="0.52" stop-color="#C9A96E"/><stop offset="1" stop-color="#7F602A"/></radialGradient>
        </defs>
        <ellipse cx="32" cy="55" rx="15" ry="3" fill="#000" opacity=".25"/>
        <circle cx="32" cy="31" r="21" fill="url(#${id}g)"/>
        <circle cx="32" cy="31" r="16" fill="#171411" stroke="#F2DAAB" stroke-opacity=".45" stroke-width="1"/>
        <path d="m23.5 31.5 5.8 5.8 11.4-12.2" stroke="#F2DAAB" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
      `);

    case 'shelf-3d':
      return wrap('0 0 88 68', `
        <defs>
          <linearGradient id="${id}w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7A5A3A"/><stop offset="1" stop-color="#4A3420"/></linearGradient>
          <linearGradient id="${id}b1" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#30414D"/><stop offset="1" stop-color="#1E2B35"/></linearGradient>
          <linearGradient id="${id}b2" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#6B4438"/><stop offset="1" stop-color="#472B22"/></linearGradient>
          <linearGradient id="${id}b3" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#C9A96E"/><stop offset="1" stop-color="#8C6D36"/></linearGradient>
        </defs>
        <rect x="6" y="54" width="76" height="6" rx="2" fill="url(#${id}w)"/>
        <rect x="14" y="18" width="12" height="36" rx="2" fill="url(#${id}b1)" stroke="#fff" stroke-opacity=".08"/>
        <path d="M17 26h6M17 30h6" stroke="#D9C398" stroke-opacity=".6" stroke-width="1.2"/>
        <rect x="28" y="10" width="14" height="44" rx="2" fill="url(#${id}b2)" stroke="#fff" stroke-opacity=".08"/>
        <rect x="31" y="18" width="8" height="2.5" rx="1" fill="#E8D2A6" opacity=".65"/>
        <rect x="44" y="22" width="11" height="32" rx="2" fill="url(#${id}b3)"/>
        <path d="m59 54 9-36 10 2.5-9 33.5z" fill="#3B4738" stroke="#fff" stroke-opacity=".1"/>
        <path d="m68 25 6 1.5" stroke="#E5D1A4" stroke-opacity=".6" stroke-width="1.2"/>
      `);

    case 'pen-3d':
      return wrap('0 0 80 68', `
        <defs>
          <linearGradient id="${id}p" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F6F0E4"/><stop offset="1" stop-color="#D5C8B2"/></linearGradient>
          <linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F5E1B3"/><stop offset="1" stop-color="#9A763B"/></linearGradient>
        </defs>
        <rect x="14" y="8" width="42" height="52" rx="4" fill="url(#${id}p)" stroke="#A79476" stroke-width=".8"/>
        <path d="M22 22h26M22 31h26M22 40h16" stroke="#6E5D48" stroke-opacity=".42" stroke-width="2" stroke-linecap="round"/>
        <path d="m46 53 20-26 6 5-20 26-9 4z" fill="url(#${id}g)"/>
        <path d="m46 53 6 5-9 4z" fill="#2A221B"/>
      `);

    case 'cards-3d':
      return wrap('0 0 80 68', `
        <defs>
          <linearGradient id="${id}a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#312922"/><stop offset="1" stop-color="#1A1612"/></linearGradient>
          <linearGradient id="${id}b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F7F1E5"/><stop offset="1" stop-color="#D8CCB6"/></linearGradient>
        </defs>
        <rect x="10" y="18" width="46" height="34" rx="5" transform="rotate(-10 33 35)" fill="url(#${id}a)" stroke="#C9A96E" stroke-opacity=".45" stroke-width="1"/>
        <rect x="24" y="14" width="46" height="34" rx="5" fill="url(#${id}b)" stroke="#9C8A6D" stroke-width=".8"/>
        <rect x="24" y="14" width="46" height="6" rx="2" fill="#C9A96E"/>
        <path d="M33 29h26M33 36h17" stroke="#6E5D48" stroke-opacity=".48" stroke-width="2" stroke-linecap="round"/>
      `);

    case 'mic-3d':
      return wrap('0 0 64 64', `
        <defs>
          <linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8A6932"/><stop offset="0.5" stop-color="#F4DEAE"/><stop offset="1" stop-color="#8A6932"/></linearGradient>
          <linearGradient id="${id}m" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3A3530"/><stop offset="1" stop-color="#1B1815"/></linearGradient>
        </defs>
        <rect x="22" y="10" width="20" height="30" rx="10" fill="url(#${id}m)" stroke="url(#${id}g)" stroke-width="2"/>
        <path d="M26 19h12M26 24h12M26 29h12" stroke="#C9A96E" stroke-opacity=".55" stroke-width="1.5" stroke-linecap="round"/>
        <path d="M16 30v4a16 16 0 0 0 32 0v-4" stroke="url(#${id}g)" stroke-width="2.6" stroke-linecap="round"/>
        <path d="M32 50v6M23 56h18" stroke="url(#${id}g)" stroke-width="2.6" stroke-linecap="round"/>
      `);

    default:
      return artIcon('book-3d', size, cls);
  }
}

export const ICON_NAMES = Object.keys(PATHS);
