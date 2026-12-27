// QX Fundamental: perfil del inversionista, portafolios recomendados y simulaciones.
// Funciones puras (sin red ni pantalla); las usan la página y las pruebas (node tests/test_fundamental.js).
// Educativo: los portafolios son modelos de referencia, no recomendaciones personalizadas de un asesor registrado.
// Cuestionario alineado (2026-11-26) con las Disposiciones de servicios de inversión de la CNBV (DOF 9-ene-2015 y reformas):
// art. 4 y Anexo 3 (elementos del perfil, preguntas claras que no induzcan, faltantes = lo más prudente, informar el perfil
// y pedir conformidad, no pedir que el cliente elija su categoría, categorías con variables cuantitativas y cualitativas y
// relación riesgo-rendimiento, confirmar cada 2 años). Referencias: FINRA 2111 (EE. UU.) y MiFID II art. 25(2) /
// Reglamento Delegado (UE) 2017/565 art. 54. Detalle y citas en REGULACION y en la skill del proyecto.
(function (root) {
  "use strict";

  // ---------------- cuestionario ----------------
  // kind: "one" (una opción) | "many" (varias) | "num" (número). Cada opción: [texto, puntos].
  // dim: "know" conocimiento · "cap" capacidad de asumir riesgo · "will" disposición · "pref" preferencias (no puntúa)
  const SECTIONS = [
    { id: "know", title: "Conocimiento y experiencia", intro: "Para saber qué tan complejo puede ser tu portafolio y cuánto explicarte.", qs: [
      { id: "k0", dim: "know", kind: "one", q: "¿Cuál es tu último nivel de estudios?", opts: [
        ["Primaria o secundaria", 0], ["Preparatoria o carrera técnica", 0.5], ["Licenciatura", 1], ["Posgrado", 1]], w: 0.5 },
      { id: "k0b", dim: "know", kind: "one", q: "¿Tu trabajo actual o alguno anterior tiene que ver con finanzas o inversiones?", opts: [
        ["No", 0], ["Algo relacionado (contabilidad, banca, economía, seguros)", 1], ["Sí, directamente (inversiones, mercados, análisis financiero)", 2]], w: 0.5 },
      { id: "k1", dim: "know", kind: "one", q: "¿Cuánto sabes de inversiones?", opts: [
        ["Nada o casi nada", 0], ["Lo básico: sé qué es una acción, un bono y un ETF", 1],
        ["Intermedio: entiendo diversificación, P/U, tasas de interés y riesgo", 2], ["Avanzado: analizo estados financieros, valuación o derivados", 3]] },
      { id: "k2", dim: "know", kind: "one", q: "¿Cuánto tiempo llevas invirtiendo en bolsa?", opts: [
        ["Nunca he invertido", 0], ["Menos de 1 año", 1], ["De 1 a 3 años", 2], ["De 3 a 10 años", 3], ["Más de 10 años", 3]] },
      { id: "k3", dim: "know", kind: "many", q: "En los últimos 2 años, ¿en qué has invertido? (marca todas las que apliquen; si en ninguna, déjala vacía)", opts: [
        ["CETES, pagarés o depósitos a plazo", 0.5], ["Fondos de inversión o ETFs", 1], ["Acciones individuales", 1],
        ["Opciones, futuros o apalancamiento", 1], ["Criptomonedas", 0.5], ["Bienes raíces o FIBRAs", 0.5]] },
      { id: "k3b", dim: "know", kind: "one", q: "En esos 2 años, ¿qué tan seguido invertiste?", opts: [
        ["No invertí", 0], ["Una o dos veces en total", 0.5], ["Varias veces al año", 2], ["Cada mes o más seguido", 3]] },
      { id: "k3c", dim: "know", kind: "one", q: "¿Cómo has invertido normalmente?", opts: [
        ["No he invertido", 0], ["Compro y mantengo por años", 2], ["Compro y vendo en semanas o meses", 2], ["Compro y vendo en el mismo día o uso dinero prestado del broker (margen)", 3]] },
      { id: "k3d", dim: "know", kind: "one", q: "¿Qué tipo de servicio de inversión has usado?", opts: [
        ["Ninguno", 0], ["Compro y vendo yo mismo en una app o casa de bolsa", 2],
        ["Un banco, casa de bolsa o asesor me recomienda y yo decido", 1], ["Alguien maneja mi cuenta por mí (fondo o gestión)", 1]] },
      { id: "k4", dim: "know", kind: "one", q: "Si las tasas de interés suben, ¿qué pasa normalmente con el precio de los bonos que ya existen?", opts: [
        ["Sube", 0], ["Baja", 3], ["No cambia", 0], ["No sé", 0]] },
      { id: "k5", dim: "know", kind: "one", q: "¿Qué es más riesgoso, en general?", opts: [
        ["Tener todo en una sola acción", 3], ["Tener todo en un ETF del S&P 500", 0], ["Es igual", 0], ["No sé", 0]] },
      { id: "k6", dim: "know", kind: "one", q: "Un fondo rindió 30% el año pasado. ¿Qué te dice eso de este año?", opts: [
        ["Que probablemente vuelva a rendir mucho", 0], ["Casi nada sobre lo que pasará este año", 3], ["Que ya no va a subir", 0], ["No sé", 0]] },
    ] },
    { id: "goals", title: "Objetivos y horizonte", intro: "El plazo es lo que más define cuánto riesgo puedes tomar.", qs: [
      { id: "o1", dim: "pref", kind: "one", q: "¿Cuál es el objetivo principal de este dinero?", opts: [
        ["Cuidar lo que tengo (que no pierda valor)", 0], ["Recibir ingresos periódicos", 1], ["Crecer de forma balanceada", 2],
        ["Crecer lo más posible a largo plazo", 3], ["Una meta concreta (casa, retiro, estudios)", 2]] },
      { id: "o2", dim: "cap", kind: "one", q: "¿Cuándo vas a necesitar la mayor parte de este dinero?", opts: [
        ["En menos de 1 año", 0], ["En 1 a 3 años", 1], ["En 3 a 5 años", 2], ["En 5 a 10 años", 3], ["En más de 10 años", 4]], w: 2 },
      { id: "o3", dim: "cap", kind: "one", q: "¿Qué edad tienes?", opts: [
        ["Menos de 30 años", 4], ["De 30 a 44 años", 3], ["De 45 a 59 años", 2], ["De 60 a 69 años", 1], ["70 años o más", 0]] },
      { id: "o4", dim: "cap", kind: "one", q: "¿Necesitarás sacar dinero de esta inversión de forma regular?", opts: [
        ["Sí, cada mes", 0], ["De vez en cuando", 2], ["No, la dejo crecer", 4]] },
    ] },
    { id: "fin", title: "Situación financiera", intro: "Tu capacidad de aguantar una caída sin tener que vender.", qs: [
      { id: "f1", dim: "cap", kind: "one", q: "¿Qué tan estables son tus ingresos?", opts: [
        ["Muy inestables o no tengo ingresos fijos", 0], ["Variables (comisiones, negocio propio)", 1], ["Estables (sueldo fijo)", 3], ["Muy estables y con otras fuentes de ingreso", 4]] },
      { id: "f2", dim: "cap", kind: "one", q: "¿Tienes un fondo de emergencia aparte de esta inversión?", opts: [
        ["No tengo", 0], ["Menos de 3 meses de gastos", 1], ["De 3 a 6 meses de gastos", 3], ["Más de 6 meses de gastos", 4]] },
      { id: "f8", dim: "cap", kind: "one", q: "¿De dónde viene el dinero que vas a invertir?", opts: [
        ["De mi ahorro (sueldo, negocio o ingresos propios)", 4], ["De una venta, herencia, liquidación o premio", 3], ["De un préstamo o crédito", 0]] },
      { id: "f9", dim: "cap", kind: "one", q: "¿Qué parte de tu ingreso mensual piensas destinar a invertir?", opts: [
        ["Más de la mitad", 1], ["Entre una cuarta parte y la mitad", 3], ["Entre 10% y una cuarta parte", 4], ["Menos de 10%", 4]] },
      { id: "f3", dim: "cap", kind: "one", q: "¿Qué parte de tu patrimonio (sin contar tu casa, y sumando lo que tengas en otros bancos o casas de bolsa) es este dinero?", opts: [
        ["Más de 75%", 0], ["De 50 a 75%", 1], ["De 25 a 50%", 3], ["Menos de 25%", 4]] },
      { id: "f4", dim: "cap", kind: "one", q: "¿Tienes deudas caras, como tarjetas de crédito que no pagas completas?", opts: [
        ["Sí, bastantes", 0], ["Algunas", 2], ["No", 4]] },
      { id: "f4b", dim: "cap", kind: "one", q: "¿Cuánto de tu ingreso mensual se va en pagar deudas (hipoteca, auto, créditos)?", opts: [
        ["Más de 40%", 0], ["Entre 20% y 40%", 2], ["Menos de 20%", 3], ["No tengo deudas", 4]] },
      { id: "f5", dim: "cap", kind: "one", q: "¿Cuántas personas dependen económicamente de ti?", opts: [
        ["Tres o más", 1], ["Una o dos", 2], ["Ninguna", 4]] },
      { id: "f6", dim: "pref", kind: "num", q: "¿Cuánto piensas invertir al inicio? (dólares)", ph: "10000" },
      { id: "f7", dim: "pref", kind: "num", q: "¿Cuánto podrías agregar cada mes? (dólares)", ph: "200" },
    ] },
    { id: "risk", title: "Tolerancia al riesgo", intro: "Cómo reaccionarías de verdad. No hay respuestas correctas.", qs: [
      { id: "t1", dim: "will", kind: "one", q: "Inviertes $10,000 y en 3 meses valen $7,500 (−25%) porque todo el mercado cayó. ¿Qué haces?", opts: [
        ["Vendo todo para no perder más", 0], ["Vendo una parte", 1], ["Espero sin hacer nada", 3], ["Compro más porque está barato", 4]], w: 2 },
      { id: "t2", dim: "will", kind: "one", q: "¿Qué rango de resultados en un año malo y uno bueno prefieres?", opts: [
        ["Muy estable: entre −2% y +6%", 0], ["Estable: entre −8% y +12%", 1], ["Con altibajos: entre −18% y +25%", 3], ["Con altibajos fuertes: entre −35% y +45%", 4]], w: 2 },
      { id: "t3", dim: "will", kind: "one", q: "¿Cuál es la mayor caída que aguantarías sin vender?", opts: [
        ["Muy poca: 5%", 0], ["Poca: 10 a 15%", 1], ["Grande: 20 a 30%", 3], ["Muy grande: 40% o más", 4]] },
      { id: "t4", dim: "will", kind: "one", q: "¿Qué frase te describe mejor?", opts: [
        ["Evito perder dinero a toda costa", 0], ["Acepto un poco de riesgo por algo más de rendimiento", 1],
        ["Acepto riesgo moderado por un rendimiento claramente mayor", 3], ["Acepto mucho riesgo por el mayor rendimiento posible", 4]] },
      { id: "t5", dim: "will", kind: "one", q: "¿Qué te molestaría más?", opts: [
        ["Perder 20% en un año", 0], ["Las dos cosas por igual", 2], ["Ganar 5% cuando el mercado ganó 25%", 4]] },
      { id: "t6", dim: "will", kind: "one", q: "En las caídas de 2020 o 2022, si tenías dinero invertido, ¿qué hiciste?", opts: [
        ["No tenía dinero invertido", 2], ["Vendí", 0], ["No hice nada", 3], ["Compré más", 4]] },
    ] },
    { id: "pref", title: "Preferencias", intro: "Para armar los portafolios a tu gusto.", qs: [
      { id: "p1", dim: "pref", kind: "one", q: "¿Cómo te gustaría manejar tu dinero?", opts: [
        ["Todo automático con pocos ETFs", 0], ["ETFs y algunas acciones que yo elija", 1], ["Me gusta analizar y elegir acciones", 2]] },
      { id: "p2", dim: "pref", kind: "one", q: "¿Dónde quieres invertir?", opts: [
        ["Sólo en Estados Unidos", 0], ["Sobre todo en Estados Unidos", 1], ["Diversificado en todo el mundo", 2]] },
      { id: "p3", dim: "pref", kind: "one", q: "¿Prefieres dividendos o crecimiento?", opts: [
        ["Prefiero recibir dividendos", 0], ["Me da igual", 1], ["Prefiero crecimiento (aunque no pague dividendos)", 2]] },
      { id: "p4", dim: "pref", kind: "one", q: "¿Quieres algo de México en tu portafolio?", opts: [["No", 0], ["Sí, una parte pequeña", 1]] },
      { id: "p5", dim: "pref", kind: "one", q: "¿Te interesa tener oro como protección?", opts: [["Sí", 1], ["No", 0]] },
      { id: "p6", dim: "pref", kind: "one", q: "¿En qué moneda vas a gastar este dinero?", opts: [["Pesos", 0], ["Dólares", 1], ["En las dos", 2]] },
      { id: "p7", dim: "pref", kind: "one", q: "¿Te importa invertir con criterios ambientales y sociales (ESG)?", opts: [["Sí", 1], ["Me da igual", 0]] },
      { id: "p8", dim: "pref", kind: "one", q: "¿Te interesa tener algo en criptomonedas?", opts: [["No", 0], ["Sí, una parte muy pequeña", 1]] },
      { id: "p9", dim: "pref", kind: "many", q: "¿Hay algo en lo que NO quieras invertir? (marca las que apliquen; si no, déjala vacía)", opts: [
        ["Armas, tabaco o apuestas", 0], ["Petróleo, gas o carbón", 0], ["Productos apalancados, inversos o derivados", 0], ["Criptomonedas", 0]] },
      { id: "p10", dim: "pref", kind: "one", q: "¿Dónde pagas tus impuestos?", opts: [["En México", 0], ["En Estados Unidos", 1], ["En otro país", 2]] },
    ] },
  ];
  const QUESTIONS = SECTIONS.flatMap((s) => s.qs);

  const PROFILE_ORDER = ["conservador", "moderado_conservador", "moderado", "crecimiento", "agresivo"];
  // Textos sin juicios de valor y con la relación riesgo-rendimiento explícita (Anexo 3, apartado C, fracciones II y III).
  const PROFILE_TEXT = {
    conservador: "Cerca de 25% en acciones y el resto en bonos, efectivo (T-bills o CETES) y algo de oro. Es el de menor riesgo y menor rendimiento esperado: las caídas suelen ser chicas, pero el dinero crece poco más que la inflación.",
    moderado_conservador: "Cerca de 40% en acciones y 60% en bonos, efectivo y oro. Riesgo bajo a medio: caídas más chicas que las del mercado de acciones y rendimiento esperado algo mayor que el conservador.",
    moderado: "Cerca de 60% en acciones y 40% en bonos, efectivo y oro. Riesgo medio: en una crisis fuerte puede caer alrededor de 30%, y a largo plazo se espera que rinda más que los dos anteriores.",
    crecimiento: "Cerca de 80% en acciones y 20% en bonos y oro. Riesgo alto: en una crisis fuerte puede caer alrededor de 40%, a cambio de un rendimiento esperado mayor a largo plazo.",
    agresivo: "100% en acciones, sin bonos. Es el de mayor riesgo y mayor rendimiento esperado: puede caer alrededor de 50% en una crisis (el S&P 500 cayó -51% en 2008-2009) y tardar años en recuperarse.",
  };
  // Variables cuantitativas y cualitativas de cada categoría (Anexo 3, apartado C, fracción I). Las caídas y rangos son
  // aproximados, de mezclas de índices de EE. UU. (S&P 500, bonos y T-bills) entre 2000 y 2025; no son promesa de nada.
  const PROFILE_INFO = {
    conservador:          { risk: "Bajo", horizon: "Menos de 3 años o no quieres sustos", drop: -0.10, year: [-0.05, 0.10] },
    moderado_conservador: { risk: "Bajo a medio", horizon: "1 a 3 años o más", drop: -0.18, year: [-0.10, 0.15] },
    moderado:             { risk: "Medio", horizon: "3 a 5 años o más", drop: -0.30, year: [-0.18, 0.22] },
    crecimiento:          { risk: "Alto", horizon: "5 años o más", drop: -0.40, year: [-0.28, 0.28] },
    agresivo:             { risk: "Muy alto", horizon: "10 años o más", drop: -0.51, year: [-0.37, 0.32] },
  };

  function profileTable() {
    return PROFILE_ORDER.map((p) => {
      const m = MIX[p], E = EXPECTED, cashR = 0.035;
      const exp = m.eq * E.us + m.bond * E.bond + m.cash * cashR + m.gold * E.gold;
      return { profile: p, eq: m.eq, fixed: m.bond + m.cash, gold: m.gold, expected: exp, text: PROFILE_TEXT[p], ...PROFILE_INFO[p] };
    });
  }

  function scoreOne(q, a) {
    if (a == null) return null;
    if (q.kind === "many") return (Array.isArray(a) ? a : []).reduce((s, i) => s + (q.opts[i] ? q.opts[i][1] : 0), 0);
    if (q.kind === "one") return q.opts[a] ? q.opts[a][1] : null;
    return null;
  }
  function missing(answers) {
    return QUESTIONS.filter((q) => q.kind !== "num" && q.kind !== "many" && (answers[q.id] == null || answers[q.id] === "")).map((q) => q.id);
  }

  // Calificación: capacidad (puede) y disposición (quiere), de 0 a 1. Manda la más baja, como en la práctica profesional.
  function evaluate(answers) {
    const acc = { cap: [0, 0], will: [0, 0], know: [0, 0] };
    for (const q of QUESTIONS) {
      if (!acc[q.dim]) continue;
      const w = q.w || 1, s = scoreOne(q, answers[q.id]);
      const max = q.kind === "many" ? 3 : Math.max(...q.opts.map((o) => o[1]));
      // Si falta la respuesta, cuenta como la opción más prudente (Anexo 3, apartado A): 0 puntos, pero sí suma al máximo.
      acc[q.dim][0] += w * Math.min(s == null ? 0 : s, max); acc[q.dim][1] += w * max;
    }
    const r = (d) => (acc[d][1] ? acc[d][0] / acc[d][1] : 0);
    const cap = r("cap"), will = r("will"), know = r("know");
    let score = Math.min(cap, will) * 0.75 + Math.max(cap, will) * 0.25;
    const cuts = [0.3, 0.45, 0.6, 0.76];
    let idx = cuts.filter((c) => score >= c).length;
    const caps = [], notes = [];
    const hz = answers.o2;
    if (hz === 0) { idx = 0; caps.push("Necesitas el dinero en menos de un año: con ese plazo una caída no da tiempo de recuperarse."); }
    else if (hz === 1 && idx > 1) { idx = 1; caps.push("Con un plazo de 1 a 3 años el perfil se limita a moderado conservador."); }
    else if (hz === 2 && idx > 2) { idx = 2; caps.push("Con un plazo de 3 a 5 años el perfil se limita a moderado."); }
    if (answers.o4 === 0 && idx > 2) { idx = 2; caps.push("Como vas a retirar dinero cada mes, el perfil se limita a moderado."); }
    if (answers.f2 === 0 && idx > 2) { idx = 2; caps.push("Sin fondo de emergencia el perfil se limita a moderado: una urgencia te obligaría a vender en mal momento."); }
    if (answers.f8 === 2 && idx > 1) { idx = 1; caps.push("Como el dinero viene de un préstamo, el perfil se limita a moderado conservador: si el mercado cae, la deuda sigue igual."); }
    const miss = missing(answers);
    if (miss.length) notes.push(`Faltan ${miss.length} respuesta${miss.length > 1 ? "s" : ""}; por regla se toma la opción más prudente en cada una. Contéstalas para un perfil más preciso.`);
    const level = know < 0.3 ? 0 : know < 0.55 ? 1 : know < 0.8 ? 2 : 3;
    if (answers.f2 === 0 || answers.f2 === 1) notes.push("Antes de invertir más, junta de 3 a 6 meses de gastos en algo líquido y seguro (CETES a 28 días o cuenta de ahorro).");
    if (answers.f4b === 0) notes.push("Más de 40% de tu ingreso se va en deudas: invertir con poco margen aumenta la probabilidad de tener que vender en una caída.");
    if (answers.f4 === 0 || answers.f4 === 1) notes.push("Pagar tarjetas que cobran 40–60% al año rinde más que cualquier inversión. Conviene hacerlo primero.");
    if (Math.abs(cap - will) > 0.3) notes.push(cap < will
      ? "Tu disposición al riesgo es mayor que tu capacidad (plazo, ingresos, fondo de emergencia). El perfil sigue a la capacidad."
      : "Tu situación permite más riesgo del que te sientes cómodo tomando. El perfil respeta tu comodidad: un portafolio que no aguantas termina vendiéndose en el peor momento.");
    if (level <= 1) notes.push("Como vas empezando, los portafolios usan pocos ETFs amplios. Las acciones individuales quedan para cuando tengas más experiencia.");
    if (answers.p6 === 0) notes.push("Vas a gastar en pesos: si inviertes en dólares, el tipo de cambio sube o baja tu resultado. La parte de efectivo conviene tenerla en CETES.");
    const noGo = new Set(Array.isArray(answers.p9) ? answers.p9 : []);
    if (noGo.has(0) || noGo.has(1)) notes.push("Pediste evitar armas, tabaco, apuestas o combustibles fósiles: los portafolios usan las versiones con filtro ESG (ESGV y VSGX). Los demás ETFs (bonos, oro, S&P 500) no tienen ese filtro; si te importa, cámbialos por sus versiones ESG.");
    if (noGo.has(2)) notes.push("Pediste evitar apalancados, inversos y derivados: ningún portafolio modelo los usa.");
    if (answers.p10 === 1) notes.push("Pagas impuestos en EE. UU.: la simulación supone un residente en México (ISR aproximado de 10%); tu caso fiscal es distinto.");
    else if (answers.p10 === 2) notes.push("Pagas impuestos en otro país: la simulación supone un residente en México; revisa con un especialista de tu país.");
    if (answers.p8 === 1 && !noGo.has(3)) notes.push(idx >= 2 && level >= 1
      ? "Cripto: si quieres, limítala a 1–5% del total y cuéntala dentro de tu parte de acciones. No entra en los portafolios modelo porque su historia es corta y muy volátil."
      : "Cripto: con tu perfil o experiencia actual conviene dejarla fuera; puede caer 70% o más en un año.");
    const profile = PROFILE_ORDER[idx];
    return { profile, idx, score, cap, will, know, level, caps, notes, text: PROFILE_TEXT[profile],
             amount: Number(answers.f6) > 0 ? Number(answers.f6) : 10000, monthly: Number(answers.f7) >= 0 && answers.f7 !== "" && answers.f7 != null ? Number(answers.f7) : 0 };
  }

  // Perfil elegido a mano: toma el resultado del cuestionario (si hay) y cambia sólo el perfil.
  // Sin cuestionario usa supuestos generales (experiencia básica, $10,000 sin aportes).
  function withProfile(ev, profile) {
    const idx = PROFILE_ORDER.indexOf(profile);
    if (idx < 0) return ev || null;
    if (ev) return { ...ev, profile, idx, text: PROFILE_TEXT[profile], quizProfile: ev.profile, quizIdx: ev.idx, manual: profile !== ev.profile };
    return { profile, idx, score: null, cap: null, will: null, know: null, level: 1, caps: [], notes: [], text: PROFILE_TEXT[profile],
             amount: 10000, monthly: 0, quizProfile: null, quizIdx: null, manual: true, noQuiz: true };
  }

  // ---------------- portafolios ----------------
  // Mezcla por perfil: acciones / bonos / efectivo / oro
  const MIX = {
    conservador: { eq: 0.25, bond: 0.50, cash: 0.20, gold: 0.05 },
    moderado_conservador: { eq: 0.40, bond: 0.42, cash: 0.13, gold: 0.05 },
    moderado: { eq: 0.60, bond: 0.30, cash: 0.05, gold: 0.05 },
    crecimiento: { eq: 0.80, bond: 0.15, cash: 0.00, gold: 0.05 },
    agresivo: { eq: 1.00, bond: 0.00, cash: 0.00, gold: 0.00 },   // 100% acciones: iguala al S&P 500 en el portafolio "Pegado al S&P"
  };
  // Clase de activo de cada ETF que usan los modelos (para la simulación a futuro)
  const ASSET = {
    VTI: "us", VOO: "us", ESGV: "us", SCHD: "usdiv", QUAL: "usq", MOAT: "usq", JQUA: "usq", USMV: "uslv", QQQ: "usgrowth", VB: "ussmall",
    VXUS: "intl", VEA: "intl", VSGX: "intl", VWO: "em", EWW: "mx",
    BND: "bond", IEF: "bond", TIP: "tips", BIL: "cash", GLD: "gold",
  };
  const NAMES = {
    VTI: "Todo el mercado de EE. UU.", VOO: "S&P 500", ESGV: "EE. UU. con filtro ESG", SCHD: "Dividendos de EE. UU.", QUAL: "Calidad EE. UU.", MOAT: "Ventaja competitiva (Morningstar)",
    JQUA: "Calidad y rentabilidad EE. UU. (JPMorgan)", USMV: "Mínima volatilidad EE. UU. (iShares)", QQQ: "Nasdaq 100 (tecnología y crecimiento)",
    VB: "Empresas pequeñas EE. UU.", VXUS: "Todo el mundo fuera de EE. UU.", VEA: "Países desarrollados fuera de EE. UU.", VSGX: "Mundo fuera de EE. UU. con ESG",
    VWO: "Mercados emergentes", EWW: "México", BND: "Bonos de EE. UU. (todo el mercado)", IEF: "Bonos del Tesoro 7–10 años", TIP: "Bonos ligados a inflación",
    BIL: "T-bills 1–3 meses (equivalente a CETES en dólares)", GLD: "Oro",
  };
  const KIND = { us: "eq", usdiv: "eq", usq: "eq", uslv: "eq", usgrowth: "eq", ussmall: "eq", intl: "eq", em: "eq", mx: "eq", bond: "bond", tips: "bond", cash: "cash", gold: "gold" };

  function round(w) {
    const out = {}; let tot = 0;
    for (const [k, v] of Object.entries(w)) if (v > 0.004) { out[k] = Math.round(v * 100) / 100; tot += out[k]; }
    const big = Object.keys(out).sort((a, b) => out[b] - out[a])[0];
    if (big) out[big] = Math.round((out[big] + 1 - tot) * 100) / 100;
    return out;
  }

  function profileMix(ev, answers) {
    const m = { ...MIX[ev.profile] };
    if (answers && answers.p5 === 1 && m.gold) { m.bond += m.gold; m.gold = 0; }   // sin oro: va a bonos
    return m;
  }
  // Perfiles que buscan menos sustos: la mitad de las acciones de EE. UU. va a mínima volatilidad (USMV)
  const CAUTIOUS = { conservador: 1, moderado_conservador: 1, moderado: 1 };

  // Referencia justa: la misma mezcla del perfil hecha sólo con índices baratos (S&P 500, bonos y T-bills).
  // Es contra lo que hay que medir cada portafolio; el S&P 500 solo es la referencia sólo del perfil agresivo.
  function referenceWeights(ev, answers) {
    const m = profileMix(ev, answers);
    return round({ VOO: m.eq, BND: m.bond, BIL: m.cash + m.gold });
  }

  function buildPortfolios(ev, answers) {
    const m = profileMix(ev, answers);
    const lowVol = CAUTIOUS[ev.profile] ? 0.5 : 0;
    const intlShare = answers.p2 === 0 ? 0.1 : answers.p2 === 1 ? 0.25 : 0.4;
    const noGo = Array.isArray(answers.p9) ? answers.p9 : [];
    const esg = answers.p7 === 0 || noGo.includes(0) || noGo.includes(1);
    const US = esg ? "ESGV" : "VTI", INTL = esg ? "VSGX" : "VXUS";
    const div = answers.p3 === 0, mx = answers.p4 === 1;
    const out = [];

    // 0. Pegado al S&P 500: la parte de acciones es 100% S&P 500 (VOO). Es lo más cerca del S&P 500 que se puede estar
    //    con el riesgo del perfil, y es también la referencia justa. Acercarse más sólo se logra con más acciones (otro perfil).
    {
      const w = round({ VOO: m.eq, BND: m.bond, BIL: m.cash, GLD: m.gold });
      out.push({ id: "sp", name: "Pegado al S&P 500", rec: true, tag: m.eq >= 0.995 ? "100% en el S&P 500: es el índice mismo" : `${Math.round(m.eq * 100)}% en el S&P 500, el resto en bonos y efectivo`,
        why: `Toda la parte de acciones va al S&P 500 (VOO). Es lo más parecido al S&P 500 que permite tu perfil: sube y baja con él en proporción a tu ${Math.round(m.eq * 100)}% de acciones. Para pegarse todavía más hay que subir de perfil (más acciones), lo que también trae caídas más grandes. Es el más simple: en nuestra investigación ningún fondo de factores le ganó al índice con significancia, por eso lo ponemos primero; los demás son alternativas.`, w });
    }

    // 1. Sencillo: 3 o 4 fondos
    {
      const w = {};
      const eqUS = m.eq * (1 - intlShare), eqIn = m.eq * intlShare;
      const core = eqUS * (1 - lowVol);
      if (div) { w[US] = core * 0.65; w.SCHD = core * 0.35; } else w[US] = core;
      if (lowVol) w.USMV = eqUS * lowVol;
      w[INTL] = eqIn * (mx ? 0.8 : 1); if (mx) w.EWW = eqIn * 0.2;
      w.BND = m.bond; w.BIL = m.cash; w.GLD = m.gold;
      out.push({ id: "simple", name: "Sencillo", tag: "pocos fondos, barato y fácil de mantener",
        why: "Tres o cuatro ETFs amplios cubren miles de empresas y bonos. Es la base que recomiendan la mayoría de los estudios: costo bajo y casi nada que vigilar." +
          (lowVol ? " La mitad de las acciones de EE. UU. va a USMV (mínima volatilidad): en la historia ha tenido caídas más chicas con un rendimiento por riesgo parecido; en mercados muy alcistas rinde menos." : ""), w: round(w) });
    }
    // 2. Diversificado: más piezas (emergentes, bonos ligados a inflación). Sin VB: las pequeñas sin filtro no tienen premio comprobado.
    {
      const w = {};
      const eqUS = m.eq * (1 - intlShare), eqIn = m.eq * intlShare;
      const core = eqUS * (1 - lowVol);
      w.VOO = core * (div ? 0.7 : 1); if (div) w.SCHD = core * 0.3; if (lowVol) w.USMV = eqUS * lowVol;
      w.VEA = eqIn * (mx ? 0.6 : 0.7); w.VWO = eqIn * 0.3; if (mx) w.EWW = eqIn * 0.1;
      w.BND = m.bond * 0.5; w.IEF = m.bond * 0.2; w.TIP = m.bond * 0.3; w.BIL = m.cash; w.GLD = m.gold;
      out.push({ id: "div", name: "Diversificado", tag: m.bond > 0 ? "más regiones y tipos de bono" : "más regiones (desarrollados y emergentes)",
        why: "Agrega países desarrollados y emergentes por separado y bonos que protegen contra inflación. No garantiza más rendimiento, pero reparte mejor los riesgos." +
          (lowVol ? " Igual que en el Sencillo, la mitad de las acciones de EE. UU. va a mínima volatilidad (USMV)." : ""), w: round(w) });
    }
    // 3. Núcleo + satélite de calidad (Buffett), si el conocimiento y el perfil lo permiten
    {
      const sat = ev.level >= 2 && ev.idx >= 2 ? (answers.p1 === 2 ? 0.2 : 0.15) : ev.level >= 1 && ev.idx >= 1 ? 0.1 : 0;
      if (sat > 0) {
        const base = out.find((p) => p.id === "simple").w, w = {};
        const eqTot = Object.entries(base).filter(([k]) => KIND[ASSET[k]] === "eq").reduce((s, [, v]) => s + v, 0);
        for (const [k, v] of Object.entries(base)) w[k] = KIND[ASSET[k]] === "eq" ? v * (1 - sat / eqTot) : v;
        w.JQUA = (w.JQUA || 0) + sat * 0.5; w.USMV = (w.USMV || 0) + sat * 0.5;
        out.push({ id: "sat", name: "Núcleo + satélite de factores", tag: `${Math.round(sat * 100)}% en rentabilidad y baja volatilidad`,
          why: `El núcleo es el portafolio Sencillo. El satélite (${Math.round(sat * 100)}%) va a empresas rentables y de calidad (JQUA) y de baja volatilidad (USMV): son las dos inclinaciones que siguieron dando algo después de publicarse en los estudios (1963–2026). Ojo: sin ventaja comprobada; en 30 fondos reales ninguno le ganó al S&P 500 con significancia. Por eso es un satélite chico, no el núcleo.`, w: round(w), sat });
      } else {
        const w = { ...out.find((p) => p.id === "simple").w };
        const fromEq = Object.entries(w).filter(([k]) => KIND[ASSET[k]] === "eq");
        const cut = 0.1; let taken = 0;
        for (const [k, v] of fromEq) { const d = v * cut; w[k] = v - d; taken += d; }
        w.BIL = (w.BIL || 0) + taken;
        out.push({ id: "safe", name: "Sencillo más defensivo", tag: "10% menos acciones",
          why: "Igual al Sencillo pero con más efectivo, por si quieres empezar con menos sustos. Puedes subir la parte de acciones cuando te sientas cómodo.", w: round(w) });
      }
    }
    // 4. Apuesta para ganarle al S&P 500 (sólo crecimiento y agresivo). Reglas fijadas ANTES de ver resultados
    //    (research_profiles.py, 2026-11-13); no se ajustaron pesos. Más Nasdaq = más riesgo, no ventaja comprobada.
    if (ev.profile === "agresivo" || ev.profile === "crecimiento") {
      const agr = ev.profile === "agresivo";
      const w = agr ? { VOO: 0.7, QQQ: 0.3 } : { VOO: 0.425, QQQ: 0.425, BND: 0.15 };
      out.push({ id: "tilt", name: "Para intentar ganarle al S&P 500", bet: true,
        tag: agr ? "70% S&P 500 + 30% Nasdaq 100 · apuesta" : "85% acciones (mitad S&P 500, mitad Nasdaq 100) + 15% bonos · apuesta",
        why: agr
          ? "Una inclinación a Nasdaq 100 (QQQ). Con datos reales: desde 2016 rindió +1.4 puntos al año más que el S&P 500 (caída máxima -27% contra -24%); desde 1999, +0.8 puntos al año pero con caída de -58% contra -51% (en 2000–2002 el Nasdaq cayó -81%). La ventaja no es estadísticamente segura: viene de tomar más riesgo y de una década buena para la tecnología. Úsalo sólo si aceptas quedar abajo del S&P 500 varios años seguidos."
          : "Más acciones (85%) y la mitad en Nasdaq 100 (QQQ), sin oro. Con datos reales: desde 2016 quedó prácticamente igual al S&P 500 (+0.1 puntos al año, caída -26% contra -24%); desde 2004, +0.7 puntos al año con caída de -44% contra -51%. La ventaja no es estadísticamente segura y depende de que la tecnología siga bien. Es más riesgo que el resto de tu perfil.",
        w: round(w) });
    }
    for (const p of out) {
      p.mix = { eq: 0, bond: 0, cash: 0, gold: 0 };
      for (const [k, v] of Object.entries(p.w)) p.mix[KIND[ASSET[k]]] += v;
    }
    return out;
  }

  // ---------------- simulaciones ----------------
  // Precios diarios -> rendimientos mensuales (último cierre de cada mes)
  function monthly(series) {
    const t = series.t, c = series.c, out = { m: [], r: [] };
    let prev = null, prevM = null;
    for (let i = 0; i < t.length; i++) {
      const ym = t[i].slice(0, 7), last = i === t.length - 1 || t[i + 1].slice(0, 7) !== ym;
      if (!last) continue;
      if (prev != null) { out.m.push(ym); out.r.push(c[i] / prev - 1); }
      prev = c[i]; prevM = ym;
    }
    return out;
  }

  // Historia real: rebalanceo mensual a los pesos objetivo. Si un ETF todavía no existía, su peso se reparte entre los demás.
  function backtest(seriesMap, weights, opts) {
    const init = opts.initial || 10000, add = opts.monthly || 0;
    const M = {};
    for (const s of Object.keys(weights)) if (seriesMap[s] && seriesMap[s].t.length > 30) M[s] = monthly(seriesMap[s]);
    const spy = seriesMap.SPY ? monthly(seriesMap.SPY) : null;
    const months = [...new Set(Object.values(M).flatMap((x) => x.m))].sort();
    const idx = Object.fromEntries(Object.entries(M).map(([s, x]) => [s, new Map(x.m.map((m, i) => [m, x.r[i]]))]));
    const spyIdx = spy ? new Map(spy.m.map((m, i) => [m, spy.r[i]])) : null;
    // tasa libre de riesgo mes a mes: T-bills (BIL) si están; si no, 0
    const bil = seriesMap.BIL && seriesMap.BIL.t.length > 30 ? monthly(seriesMap.BIL) : null;
    const rfIdx = bil ? new Map(bil.m.map((m, i) => [m, bil.r[i]])) : null;
    const ex = [];
    let v = init, vs = init, contrib = init, peak = init, mdd = 0, unit = 1, unitPeak = 1;
    const path = [], ret = [], years = {};
    for (const m of months) {
      let ws = 0, acc = 0;
      for (const [s, w] of Object.entries(weights)) { const r = idx[s] && idx[s].get(m); if (r != null) { ws += w; acc += w * r; } }
      if (ws < 0.5) continue;              // menos de la mitad del portafolio existía: no cuenta
      const r = acc / ws, rs = spyIdx ? spyIdx.get(m) ?? 0 : 0;
      v = v * (1 + r) + add; vs = vs * (1 + rs) + add; contrib += add;
      unit *= 1 + r; unitPeak = Math.max(unitPeak, unit); mdd = Math.min(mdd, unit / unitPeak - 1);
      ret.push(r); ex.push(r - (rfIdx ? rfIdx.get(m) ?? 0 : 0)); path.push({ m, v, vs, contrib });
      const y = m.slice(0, 4); years[y] = (years[y] ?? 1) * (1 + r);
      peak = Math.max(peak, v);
    }
    if (ret.length < 12) return null;
    const n = ret.length, mean = ret.reduce((s, x) => s + x, 0) / n;
    const sd = Math.sqrt(ret.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1));
    const cagr = Math.pow(unit, 12 / n) - 1;
    // Sharpe: rendimiento extra sobre T-bills por unidad de riesgo (mensual, anualizado)
    const exM = ex.reduce((s, x) => s + x, 0) / n, exSd = Math.sqrt(ex.reduce((s, x) => s + (x - exM) ** 2, 0) / (n - 1));
    const sharpe = exSd > 0 ? (exM / exSd) * Math.sqrt(12) : null;
    const yr = Object.entries(years).map(([y, g]) => ({ y, r: g - 1 }));
    return { path, months: n, start: path[0].m, end: path[path.length - 1].m, final: v, finalSpy: vs, contributed: contrib,
             cagr, vol: sd * Math.sqrt(12), sharpe, maxDD: mdd, worstYear: yr.reduce((a, b) => (b.r < a.r ? b : a), yr[0]), bestYear: yr.reduce((a, b) => (b.r > a.r ? b : a), yr[0]), years: yr };
  }

  // Supuestos a futuro (rendimiento anual nominal en dólares). Más bajos que los últimos 10 años a propósito:
  // en 2016-2026 las acciones de EE. UU. rindieron muy por arriba de su promedio de largo plazo.
  const EXPECTED = { us: 0.065, usdiv: 0.065, usq: 0.065, uslv: 0.06, usgrowth: 0.065, ussmall: 0.07, intl: 0.07, em: 0.075, mx: 0.075, bond: 0.043, tips: 0.042, cash: null, gold: 0.04 };
  const VOL_FALLBACK = { us: 0.16, usdiv: 0.15, usq: 0.15, uslv: 0.12, usgrowth: 0.21, ussmall: 0.21, intl: 0.16, em: 0.2, mx: 0.24, bond: 0.06, tips: 0.06, cash: 0.005, gold: 0.15 };

  // Comisión anual de cada ETF (expense ratio, aprox. 2026). Los precios históricos ya la traen descontada,
  // pero los rendimientos esperados de arriba son de la clase de activo, así que en la simulación se resta.
  const TER = { VTI: 0.0003, VOO: 0.0003, ESGV: 0.0009, SCHD: 0.0006, QUAL: 0.0015, MOAT: 0.0046, JQUA: 0.0012, USMV: 0.0015, QQQ: 0.002, VB: 0.0005,
    VXUS: 0.0005, VEA: 0.0003, VSGX: 0.0012, VWO: 0.0007, EWW: 0.005, BND: 0.0003, IEF: 0.0015, TIP: 0.0018, BIL: 0.0014, GLD: 0.004, SPY: 0.0009 };
  // Supuestos para «lo que te quedaría de verdad»: inflación de largo plazo en dólares e ISR aproximado sobre la ganancia al vender.
  // El ISR de un residente en México con broker extranjero depende de su caso (10% o tasa progresiva): confírmalo con un contador.
  const REAL = { inflation: 0.025, isr: 0.10 };
  // Dividendo aproximado de cada clase de activo (para la retención de EE. UU. a residentes en México: 10% con W-8BEN,
  // 30% sin él). Bonos y T-bills: la mayoría de sus pagos son «intereses calificados» exentos de retención; se dejan en 0.
  const DIVY = { us: 0.013, usdiv: 0.035, usq: 0.013, uslv: 0.02, usgrowth: 0.006, ussmall: 0.015, intl: 0.03, em: 0.028, mx: 0.035, bond: 0, tips: 0, cash: 0, gold: 0 };

  const num0 = (x) => (typeof x === "number" && isFinite(x) ? x : 0);
  function mulberry(seed) { return function () { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function gauss(rnd) { let u = 0, v = 0; while (u === 0) u = rnd(); while (v === 0) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  function cholesky(A) {
    const n = A.length, L = A.map(() => new Array(n).fill(0));
    for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
      let s = A[i][j]; for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      L[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-12)) : s / L[j][j];
    }
    return L;
  }

  // Monte Carlo: rendimientos mensuales con las volatilidades y correlaciones reales de cada ETF (desde 2016)
  // y los rendimientos esperados de EXPECTED. Devuelve percentiles por año y la probabilidad de terminar abajo de lo aportado.
  function monteCarlo(seriesMap, weights, opts) {
    const years = opts.years || 10, init = opts.initial || 10000, add = opts.monthly || 0, N = opts.paths || 2000, rf = opts.rf ?? 0.04;
    const syms = Object.keys(weights).filter((s) => weights[s] > 0);
    const M = {}; for (const s of syms) if (seriesMap[s]) M[s] = monthly(seriesMap[s]);
    const common = syms.filter((s) => M[s] && M[s].r.length >= 24);
    const months = common.length ? [...new Set(common.flatMap((s) => M[s].m))].sort() : [];
    const mp = Object.fromEntries(common.map((s) => [s, new Map(M[s].m.map((m, i) => [m, M[s].r[i]]))]));
    const n = syms.length;
    const sd = syms.map((s) => {
      const r = M[s] ? M[s].r : [];
      if (r.length < 24) return VOL_FALLBACK[ASSET[s]] / Math.sqrt(12);
      const mu = r.reduce((a, b) => a + b, 0) / r.length;
      return Math.sqrt(r.reduce((a, b) => a + (b - mu) ** 2, 0) / (r.length - 1));
    });
    const C = syms.map((a, i) => syms.map((b, j) => {
      if (i === j) return 1;
      if (!mp[a] || !mp[b]) return 0.3;
      const xs = [], ys = []; for (const m of months) { const x = mp[a].get(m), y = mp[b].get(m); if (x != null && y != null) { xs.push(x); ys.push(y); } }
      if (xs.length < 24) return 0.3;
      const mx = xs.reduce((s, x) => s + x, 0) / xs.length, my = ys.reduce((s, x) => s + x, 0) / ys.length;
      let sxy = 0, sxx = 0, syy = 0; for (let k = 0; k < xs.length; k++) { sxy += (xs[k] - mx) * (ys[k] - my); sxx += (xs[k] - mx) ** 2; syy += (ys[k] - my) ** 2; }
      return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
    }));
    const L = cholesky(C);
    // media mensual logarítmica para que el rendimiento anual esperado sea EXPECTED
    const fee = (s) => (opts.fees === false ? 0 : TER[s] ?? 0.002);
    const wh = num0(opts.withholding);                                   // retención a dividendos (0, 0.10 o 0.30)
    const drag = (s) => wh * (DIVY[ASSET[s]] ?? 0.015);
    const mu = syms.map((s, i) => { const a = ASSET[s], e = (a === "cash" ? rf : EXPECTED[a] ?? 0.06) - fee(s) - drag(s); return Math.log(1 + e) / 12 - (sd[i] ** 2) / 2; });
    // Remuestreo de meses reales (bootstrap): toma meses completos de la historia (todos los ETFs juntos), así guarda
    // las colas gordas y las correlaciones de las crisis, que la curva normal subestima. Se quita el promedio histórico
    // de cada ETF y se pone el rendimiento esperado bajo de EXPECTED. Con menos de 36 meses comunes se usa la normal.
    const joint = months.filter((m) => syms.every((s) => mp[s] && mp[s].get(m) != null));
    const boot = opts.method !== "normal" && syms.every((s) => mp[s]) && joint.length >= 36;
    let H = null;
    if (boot) {
      H = joint.map((m) => syms.map((s) => Math.log(1 + mp[s].get(m))));
      const avg = syms.map((_, i) => H.reduce((a, row) => a + row[i], 0) / H.length);
      H = H.map((row) => row.map((x, i) => x - avg[i]));
    }
    const varH = syms.map((_, i) => (H ? H.reduce((a, row) => a + row[i] ** 2, 0) / H.length : 0));
    const w = syms.map((s) => weights[s]);
    const rnd = mulberry(opts.seed || 42);
    const T = years * 12, finals = [], byYear = Array.from({ length: years + 1 }, () => []);
    let below = 0, lostHalf = 0;
    const contributed = init + add * T;
    const infl = opts.inflation ?? REAL.inflation, isr = opts.isr ?? REAL.isr, deflate = Math.pow(1 + infl, years);
    // ISR: por casa de bolsa mexicana (SIC) es 10% sobre la ganancia actualizada por inflación (el costo se actualiza
    // con el INPC); con broker extranjero se acumula a tu tasa (opts.isr) sobre la ganancia nominal en pesos.
    const isrMode = opts.isrMode === "ext" ? "ext" : "sic", goal = num0(opts.goal);
    let basisIdx = init * deflate;
    for (let t = 1; t <= T; t++) basisIdx += add * Math.pow(1 + infl, (T - t) / 12);
    const taxBase = isrMode === "sic" ? basisIdx : contributed;
    const nets = [];
    let contribReal = init;                                            // cada aportación en dinero de hoy, según su fecha
    for (let t = 1; t <= T; t++) contribReal += add / Math.pow(1 + infl, t / 12);
    for (let p = 0; p < N; p++) {
      let v = init, peak = 1, unit = 1, worst = 0;
      byYear[0].push(v);
      for (let t = 1; t <= T; t++) {
        let r = 0;
        if (boot) { const row = H[Math.floor(rnd() * H.length)]; for (let i = 0; i < n; i++) r += w[i] * (Math.exp(mu[i] + (sd[i] ** 2) / 2 - varH[i] / 2 + row[i]) - 1); }
        else {
          const z = syms.map(() => gauss(rnd));
          for (let i = 0; i < n; i++) { let e = 0; for (let k = 0; k <= i; k++) e += L[i][k] * z[k]; r += w[i] * (Math.exp(mu[i] + sd[i] * e) - 1); }
        }
        v = v * (1 + r) + add; unit *= 1 + r; peak = Math.max(peak, unit); worst = Math.min(worst, unit / peak - 1);
        if (t % 12 === 0) byYear[t / 12].push(v);
      }
      finals.push(v); if (v < contributed) below++; if (worst <= -0.3) lostHalf++;
      nets.push((v - Math.max(0, v - taxBase) * isr) / deflate);   // después de ISR y en dinero de hoy
    }
    const pct = (arr, q) => { const b = [...arr].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(q * b.length))]; };
    const bands = byYear.map((a, y) => ({ y, p10: pct(a, 0.1), p50: pct(a, 0.5), p90: pct(a, 0.9) }));
    const expGross = syms.reduce((s, sym, i) => s + w[i] * (ASSET[sym] === "cash" ? rf : EXPECTED[ASSET[sym]] ?? 0.06), 0);
    const feeW = syms.reduce((s, sym, i) => s + w[i] * (fee(sym) + drag(sym)), 0);
    return { years, contributed, bands, p10: pct(finals, 0.1), p50: pct(finals, 0.5), p90: pct(finals, 0.9),
             probBelow: below / N, probDD30: lostHalf / N, expRet: expGross - feeW, expGross, fee: feeW, paths: N, method: boot ? "bootstrap" : "normal", months: boot ? H.length : 0,
             withholding: wh, isrMode,
             real: { p10: pct(nets, 0.1), p50: pct(nets, 0.5), p90: pct(nets, 0.9), inflation: infl, isr, contributedReal: contribReal,
                     probBelowReal: nets.filter((x) => x < contribReal).length / N },
             goal: goal > 0 ? goal : null, probGoal: goal > 0 ? nets.filter((x) => x >= goal).length / N : null };
  }

  // Meta con fecha: ¿cuánto hay que aportar cada mes para llegar a la meta (en dinero de hoy, después de ISR) en el
  // `target` de los escenarios (80% por omisión)? Usa los mismos escenarios (misma semilla) para cada aporte, así la
  // probabilidad sólo sube con el aporte y basta una búsqueda binaria. Devuelve null si la meta no aplica.
  function goalPlan(seriesMap, weights, opts) {
    const goal = num0(opts.goal), target = opts.target || 0.8;
    if (!(goal > 0)) return null;
    const run = (add) => monteCarlo(seriesMap, weights, { ...opts, monthly: add, paths: opts.searchPaths || 500 }).probGoal;
    const T = (opts.years || 10) * 12;
    if (run(0) >= target) return { goal, target, monthly: 0, already: true };
    let lo = 0, hi = Math.max(50, goal / T), cap = goal * 2;   // tope de seguridad: nunca debería llegar
    while (run(hi) < target) { lo = hi; hi *= 2; if (hi > cap) return { goal, target, monthly: null, tooFar: true }; }
    for (let k = 0; k < 14 && hi - lo > 5; k++) { const mid = (lo + hi) / 2; if (run(mid) >= target) hi = mid; else lo = mid; }
    const step = hi < 200 ? 5 : hi < 2000 ? 10 : 50;
    return { goal, target, monthly: Math.ceil(hi / step) * step, already: false };
  }

  // Costo anual del portafolio: comisión (expense ratio) de cada ETF por su peso
  function costOf(weights) {
    return Object.entries(weights).reduce((s, [k, w]) => s + w * (TER[k] ?? 0.002), 0);
  }

  // Pesos actuales por clase de activo contra la mezcla del portafolio recomendado
  function mixOf(holdings, cash, assetBucket) {
    const tot = holdings.reduce((s, h) => s + h.value, 0) + cash;
    const mix = { eq: 0, bond: 0, cash: cash / (tot || 1), gold: 0, other: 0 };
    for (const h of holdings) {
      const b = h.bucket || assetBucket(h.symbol, h.prof);
      const k = b.kind === "stock" ? "eq" : ({ bonds: "bond", gold: "gold", crypto: "other", leveraged: "other" })[b.cls] || "eq";
      mix[k] += h.value / (tot || 1);
    }
    return mix;
  }

  // Confirmación periódica del perfil (Anexo 3, apartado C: al menos cada 2 años)
  const REVIEW_DAYS = 730;
  function needsReview(profileAt, confirmedAt, now) {
    const t = (d) => (d ? Date.parse(d) || 0 : 0);
    const last = Math.max(t(profileAt), t(confirmedAt));
    if (!last) return false;
    return ((now == null ? Date.now() : now) - last) / 864e5 > REVIEW_DAYS;
  }

  const QXP = { SECTIONS, QUESTIONS, PROFILE_ORDER, PROFILE_TEXT, PROFILE_INFO, REVIEW_DAYS, profileTable, needsReview, MIX, ASSET, NAMES, KIND, EXPECTED, TER, REAL, DIVY, evaluate, withProfile, missing, buildPortfolios, referenceWeights, monthly, backtest, monteCarlo, goalPlan, costOf, mixOf };
  if (typeof module !== "undefined" && module.exports) module.exports = QXP; else root.QXP = QXP;
})(typeof self !== "undefined" ? self : this);
