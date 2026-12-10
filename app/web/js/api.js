/* Cliente HTTP mínimo do app local.
   Todas as rotas são relativas porque o frontend é servido pelo próprio
   FastAPI em http://127.0.0.1:<porta>. */
(function () {
  "use strict";

  function messageFrom(data, status) {
    if (data && data.detail) {
      if (typeof data.detail === "string") return data.detail;
      if (data.detail.message) return data.detail.message;
    }
    if (data && data.message) return data.message;
    return "O servidor respondeu com erro " + status + ".";
  }

  async function request(path, options) {
    const config = options || {};
    const headers = Object.assign({ Accept: "application/json" }, config.headers || {});
    if (config.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    const response = await fetch(path, Object.assign({}, config, { headers })).catch(function () {
      const error = new Error(
        "Não consegui falar com o servidor local. Verifique se o app está aberto e tente de novo."
      );
      error.offline = true;
      throw error;
    });
    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (error) {
        data = text;
      }
    }
    if (!response.ok) {
      const error = new Error(messageFrom(data, response.status));
      error.status = response.status;
      error.detail = data && data.detail;
      throw error;
    }
    return data;
  }

  window.TMM_API = {
    get: function (path) {
      return request(path);
    },
    post: function (path, body) {
      return request(path, {
        method: "POST",
        body: JSON.stringify(body || {})
      });
    }
  };
})();
