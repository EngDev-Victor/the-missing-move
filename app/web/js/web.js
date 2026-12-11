/* Web mode: senha universal + dados locais no navegador (MVP em construção). */
(function () {
  "use strict";

  var SESSION_KEY = "tmm.web.session";
  var MODE_KEY = "tmm.mode";
  // Troque esta senha antes de publicar.
  var UNIVERSAL_PASSWORD = "rakerls2026";

  function mode() {
    try { return localStorage.getItem(MODE_KEY) || ""; } catch (e) { return ""; }
  }
  function setMode(value) {
    try {
      if (value) localStorage.setItem(MODE_KEY, value);
      else localStorage.removeItem(MODE_KEY);
    } catch (e) {}
  }
  function isForcedWeb() {
    try {
      var q = new URLSearchParams(location.search);
      if (q.get("web") === "1") return true;
      if (q.get("mode") === "web") return true;
    } catch (e) {}
    return mode() === "web";
  }
  function getSession() {
    try {
      var raw = localStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function setSession(session) {
    try {
      if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
      else localStorage.removeItem(SESSION_KEY);
    } catch (e) {}
  }
  function clearSession() { setSession(null); }

  function isAuthed() {
    var s = getSession();
    return !!(s && s.ok && s.username);
  }

  function username() {
    var s = getSession();
    return (s && s.username) || "";
  }

  async function sha256(text) {
    var enc = new TextEncoder().encode(String(text));
    var buf = await crypto.subtle.digest("SHA-256", enc);
    var arr = Array.from(new Uint8Array(buf));
    return arr.map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  }

  async function login(password, chessUser) {
    var user = String(chessUser || "").trim();
    if (!user) throw new Error("Digite seu usuário do Chess.com.");
    if (String(password || "") !== UNIVERSAL_PASSWORD) {
      throw new Error("Senha incorreta.");
    }
    var session = {
      ok: true,
      username: user,
      at: new Date().toISOString(),
      pw: await sha256(String(password)) // só marcador local, não segurança real
    };
    setSession(session);
    setMode("web");
    return session;
  }

  window.TMM_WEB = {
    UNIVERSAL_PASSWORD: UNIVERSAL_PASSWORD,
    mode: mode,
    setMode: setMode,
    isForcedWeb: isForcedWeb,
    getSession: getSession,
    setSession: setSession,
    clearSession: clearSession,
    isAuthed: isAuthed,
    username: username,
    login: login
  };
})();
