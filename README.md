# QX Backend

Rutina diaria automática para la terminal QX. Corre sola en GitHub Actions después del cierre del mercado (lunes a viernes) y:

1. Baja los precios diarios de Alpaca: S&P 500 más acciones líquidas de todo el mercado (precio ≥ $5 y ≥ $5M diarios negociados).
2. Guarda las velas en Supabase (Postgres).
3. Califica la lista del día anterior con las reglas realistas: compra en la apertura, se salta si abre más de 1 ATR arriba, stop a 1.5 ATR y objetivo a 3 ATR.
4. Reentrena el modelo (también con sus propios resultados reales) y guarda la lista de 10 acciones para la siguiente sesión. Máximo 3 fuera del S&P y descarta las que subieron más de 40% en el día.
5. Te manda el resumen por Telegram.

No es asesoría financiera.

## Configuración (una sola vez)

### 1. Alpaca (precios, gratis)
1. Crea una cuenta en https://alpaca.markets y entra a **Paper Trading**.
2. En el panel, **API Keys → Generate**. Copia el *Key ID* y el *Secret Key*.

### 2. Supabase (base de datos, gratis)
1. Crea un proyecto en https://supabase.com.
2. Abre **SQL Editor**, pega el contenido de `schema.sql` y dale **Run**.
3. En **Project Settings → API** copia la *Project URL* y la llave **service_role** (no la `anon`).

### 3. Telegram (mensajes)
1. En Telegram habla con **@BotFather**, manda `/newbot` y copia el *token*.
2. Mándale cualquier mensaje a tu bot nuevo.
3. Abre `https://api.telegram.org/bot<TOKEN>/getUpdates` en el navegador y copia el número de `"chat":{"id": ...}`.

### 4. Secretos en GitHub
En el repositorio: **Settings → Secrets and variables → Actions → New repository secret**. Crea estos seis:

| Secreto | Valor |
|---|---|
| `ALPACA_KEY_ID` | Key ID de Alpaca |
| `ALPACA_SECRET_KEY` | Secret Key de Alpaca |
| `SUPABASE_URL` | Project URL de Supabase |
| `SUPABASE_SERVICE_KEY` | llave service_role de Supabase |
| `TELEGRAM_BOT_TOKEN` | token de BotFather |
| `TELEGRAM_CHAT_ID` | tu chat id |

Opcional: `ALPHAVANTAGE_KEY` con tu llave gratis de https://www.alphavantage.co/support/#api-key. Con ella el swing no compra acciones que reportan resultados durante los 5 días.

Opcional, en la pestaña **Variables**: `QX_CAPITAL` (capital, para calcular acciones), `QX_RISK` (riesgo por operación, ej. `0.01`) y `QX_MAXPOS` (tope por posición, ej. `0.2`).

Nunca pegues estas llaves en un chat ni en el código.

### 5. Primera corrida
En **Actions → QX diario → Run workflow**. Si todo está bien, te llega el mensaje a Telegram. Después corre solo a las 21:30 y 22:30 UTC (la segunda es respaldo; si la lista ya existe no hace nada).

## Alertas durante la sesión

El workflow **QX alertas** revisa cada 15 minutos con el mercado abierto y te avisa por Telegram si una acción de la lista de hoy abrió arriba de «No comprar arriba de», si una posición abierta cae más de 2 ATR desde la compra, y en la última hora qué lista se vende al cierre. Cada aviso llega una sola vez al día.

## Noticias

Cada tarde la rutina lee los titulares del día (Alpaca/Benzinga, gratis), los califica con un léxico financiero y manda la sección **📰 Noticias del día**: cómo cerró el SPY, la reacción del mercado a noticias buenas y malas, titulares macro, las acciones que más se movieron con noticia, los temas que vienen creciendo (5 sesiones contra las 20 anteriores) y las acciones con atención inusual. Se guarda en `news_market` y `news_daily`. Si falla, el resto de la rutina sigue. `news_research.py` mide con 3 años de historia si las noticias mejoran el swing antes de meterlas al modelo.

## Reporte semanal

El workflow **QX semanal** corre los viernes a las 23:45 UTC (5:45pm en México), después de la rutina diaria, y te manda por Telegram el **📊 Resumen semanal**: el swing de 5 días contra el SPY día por día, las listas que se vendieron en la semana (con la mejor y la peor acción), el acumulado real desde el arranque con cuántas semanas le ganó al SPY, y el modelo de 1 día como comparación. Si el viernes todavía no estaba el resultado del día, lo manda el respaldo del sábado a las 15:00 UTC. Nunca se manda dos veces la misma semana (salvo con `force`). También lo puedes pedir cuando quieras con `/semana`.

## Comandos del bot

El workflow **QX bot** escucha tus mensajes de 7am a 10pm (hora de México) y contesta en segundos: `/lista` (lista swing más reciente), `/posiciones` (listas abiertas, cuánto van y cuándo se venden), `/resultados` (acumulado real contra SPY), `/noticias` (noticias del último cierre), `/semana` (reporte de la semana contra SPY) y `/ayuda`. Sólo le contesta a tu chat.

## Tablero fundamental (aparte del trading)

Página `docs/fundamental/` (https://javiomt-dotcom.github.io/qx-backend/fundamental/), con el mismo inicio de sesión que la app. No toca el motor, Telegram ni la app.

- **Mi perfil:** cuestionario de 31 preguntas (conocimiento, objetivos y plazo, situación financiera, tolerancia al riesgo, preferencias) que da uno de 5 perfiles, 3 portafolios modelo de ETFs y su simulación: historia real desde 2016 contra el S&P 500 y 2,000 escenarios a futuro (Monte Carlo). El perfil configura las recomendaciones del portafolio y la lectura de riesgo de cada empresa. Respuestas en `fa_settings.answers`; reglas en `docs/fundamental/profile.js`.
- **Buscar empresa:** precio, beta (5 años mensual y 1 año diaria), riesgo contra SPY, múltiplos, DCF de dos etapas sobre ventas de los últimos 12 meses (escenarios pesimista, base y optimista, sensibilidad y DCF al revés), calidad (ROIC, márgenes), salud (deuda, Piotroski, Altman), prueba Buffett, analistas, próximo reporte e historial de 10 años.
- **Mi portafolio:** posiciones en `fa_positions`, perfil y efectivo en `fa_settings`; beta, Sharpe, Sortino, volatilidad, peor caída, alfa, VaR, correlaciones, riesgo por posición y recomendaciones educativas.
- **Favoritos:** `fa_watchlist`, con precio, rango de 52 semanas, P/U, beta, dividendo, margen DCF y tu precio objetivo.
- Datos: Edge Function `supabase/functions/fundamentals` (Finnhub, SEC EDGAR, Alpaca, FRED), caché en `fa_cache`. Tablas en `supabase/fundamental.sql`. Revisión rápida: `GET .../functions/v1/fundamentals?selftest=1`.
- Cálculos en `docs/fundamental/calc.js`; pruebas: `node tests/test_fundamental.js`.

## Correr en tu computadora

```bash
pip install -r requirements.txt
python tests/test_daily.py          # pruebas con datos sintéticos
python daily.py --local             # usa SQLite (qx.sqlite) en lugar de Supabase
python daily.py --force             # rehace la lista del día aunque ya exista
```

## Estructura

- `daily.py`: la rutina completa.
- `intraday.py`: alertas durante la sesión.
- `bot.py`: comandos de Telegram.
- `weekly.py`: reporte semanal contra SPY.
- `qx/swing.py`: estrategia swing de 5 días.
- `qx/earnings.py`: calendario de reportes de resultados.
- `qx/engine.py`: modelo (regresión logística con calibración), backtest y reglas de entrada.
- `qx/data_alpaca.py`: precios, activos y calendario de Alpaca.
- `qx/store.py`: Supabase y SQLite con la misma interfaz.
- `qx/notify.py`: mensajes de Telegram.
- `schema.sql`: tablas de la base de datos.
- `.github/workflows/daily.yml`: el horario automático.
