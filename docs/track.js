// QX: medición de uso propia. Manda eventos mínimos a Supabase (RPC qx_track), sin terceros ni cookies.
// Se apaga si la persona lo desactiva en el aviso de privacidad (llave qx_no_analytics) o si el navegador
// manda «No rastrear» / Global Privacy Control. Nunca rompe la página: los errores se ignoran.
window.QXT = (() => {
  const OFF = "qx_no_analytics";
  let client = null, app = "", last = "";
  const off = () => {
    try { return localStorage.getItem(OFF) === "1" || navigator.globalPrivacyControl === true || navigator.doNotTrack === "1"; }
    catch (e) { return true; }
  };
  function init(sb, appName){ client = sb; app = appName; }
  function track(event, props){
    if (!client || off()) return;
    try { client.rpc("qx_track", {p_app: app, p_event: event, p_props: props || {}}).then(() => {}, () => {}); } catch (e) {}
  }
  // Igual que track pero no repite el mismo evento seguido (por ejemplo, volver a la misma pestaña).
  function change(event, props){ const k = event + JSON.stringify(props || {}); if (k === last) return; last = k; track(event, props); }
  return {init, track, change, off};
})();
