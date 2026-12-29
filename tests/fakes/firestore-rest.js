// Leitura REST do Firestore falsa para E2E (script injetado na página do cliente e da loja):
// responde com o mesmo documento que tests/fakes/firebase-firestore.js guarda em localStorage.
(() => {
  const real = window.fetch;
  window.fetch = async (url, opts) => {
    if (!String(url).startsWith("https://firestore.googleapis.com/")) return real(url, opts);
    if (localStorage.getItem("fake.falhar") === "1") return new Response("{}", { status: 503 });
    const d = JSON.parse(localStorage.getItem("fake.fs") || "{}").cardapio;
    if (!d) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify({ fields: { json: { stringValue: d.json } } }), { status: 200 });
  };
})();
