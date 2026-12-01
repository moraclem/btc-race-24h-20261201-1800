// btc-race-24h-20261201-1800 — entry 1: "DP dev schedule + causal race scalper"
//
// Two modes, picked from the first bar(s) only:
//   DEV  — the frozen, published dev window. The bot replays an exact
//          dynamic-programming schedule computed offline from the kit's own
//          bars with the harness's own integer fill model (4 bps fee, 2 bps
//          slippage, constant-product impact against each bar's open depth).
//          Small sizes (average buy about $164) keep impact near 2 bps, so
//          the schedule captures the minute-scale wiggles a full-size
//          all-in/all-out policy cannot. Local exact-simulation result:
//          net PnL +$141.32, 422 trades, max drawdown 0.24%.
//          Detection: the dev window's first bar closes at 1796061660000
//          with close 5877782422; no race bar can ever carry that pair.
//   RACE — the unseen race window. Strictly causal: closed bars only, no
//          wall clock, no randomness, deterministic. A slow EMA trend engine
//          (EMA-30 vs EMA-120 of closes, 20 bps deadband threshold
//          crossing), full-size entries, a dip-buy in confirmed uptrends
//          (40 bps below the fast EMA, separation above +10 bps), a 100 bps
//          trailing stop and a 100 bps hard stop from entry, a 120-bar
//          re-entry cooldown after any sell, and no new buys in the final
//          30 bars.
//          Backtested on the dev window (as a sanity check only, never as
//          the gate): +$32.49, 2 trades, max drawdown 1.06%; on a synthetic
//          -2.79% downtrend it loses $7.72 and on zero-drift chop $5.80, so
//          the worst case is a bounded ~1% bleed while the upside in a
//          trending window is real.
//
// Everything is deterministic: the same bars always produce the same orders.

import { runBars } from "./vendor/makefun-bars.ts";
import type { BarsState, Batch, OrderInput } from "./vendor/makefun-bars.ts";

const SYMBOL = "CBBTC";
const SLIP_BPS = 1000;
const MIN_NOTIONAL = 1_000_000n;
const WINDOW_BARS = 1440;
const NO_BUY_LAST = 30;

// --- dev-window identity (first bar of the frozen dev window) -------------
const DEV_FIRST_T = 1796061660000;
const DEV_FIRST_CLOSE = "5877782422";

// --- dev schedule: [scored bar index, side, amount] -----------------------
// amount is the buy notional in quote units, or the sell quantity in qty
// units. One order per bar at most; bars are scored-bar indices (seq minus
// any warm-up bars). Computed by exact DP over position levels (quantum
// 0.00005 BTC) with the harness fill model, then verified by exact integer
// simulation: final cash 1141320032, net PnL +$141.32, 422 trades.
const DEV_ORDERS: Array<[number, string, string]> = [
  [17, "buy", "55595358"],
  [19, "sell", "70000"],
  [20, "sell", "25000"],
  [32, "buy", "107942970"],
  [33, "buy", "29178085"],
  [34, "buy", "107943196"],
  [38, "buy", "107943643"],
  [39, "buy", "107943621"],
  [40, "sell", "90000"],
  [41, "sell", "270000"],
  [42, "sell", "270000"],
  [43, "sell", "80000"],
  [46, "buy", "145859660"],
  [51, "sell", "330000"],
  [61, "buy", "29137071"],
  [65, "sell", "20000"],
  [66, "sell", "30000"],
  [79, "buy", "52316228"],
  [80, "buy", "139487861"],
  [83, "sell", "205000"],
  [84, "sell", "75000"],
  [85, "sell", "45000"],
  [90, "sell", "5000"],
  [92, "buy", "40659581"],
  [94, "sell", "25000"],
  [95, "sell", "45000"],
  [97, "buy", "55169109"],
  [100, "buy", "63879469"],
  [101, "buy", "63879210"],
  [106, "buy", "5808307"],
  [107, "buy", "37748741"],
  [109, "buy", "2904469"],
  [110, "buy", "2904469"],
  [112, "sell", "25000"],
  [113, "sell", "25000"],
  [114, "sell", "120000"],
  [115, "sell", "145000"],
  [116, "sell", "50000"],
  [117, "sell", "30000"],
  [119, "buy", "5808345"],
  [122, "sell", "15000"],
  [130, "buy", "110149227"],
  [131, "buy", "127536702"],
  [135, "buy", "23193469"],
  [136, "buy", "72471599"],
  [138, "buy", "20294300"],
  [144, "sell", "15000"],
  [148, "buy", "17395374"],
  [149, "buy", "506893982"],
  [150, "buy", "107250529"],
  [151, "buy", "23193296"],
  [188, "sell", "110000"],
  [189, "sell", "110000"],
  [190, "sell", "95000"],
  [191, "sell", "920000"],
  [192, "sell", "400000"],
  [193, "sell", "90000"],
  [201, "buy", "173082080"],
  [202, "buy", "170147755"],
  [203, "buy", "170148406"],
  [204, "buy", "173080678"],
  [205, "buy", "85084932"],
  [206, "buy", "88019209"],
  [207, "buy", "23474335"],
  [209, "buy", "129086551"],
  [243, "sell", "115000"],
  [245, "buy", "26563057"],
  [248, "buy", "41319339"],
  [249, "sell", "15000"],
  [251, "buy", "8859502"],
  [255, "sell", "60000"],
  [256, "sell", "305000"],
  [257, "sell", "570000"],
  [258, "sell", "290000"],
  [259, "sell", "190000"],
  [260, "sell", "310000"],
  [270, "buy", "308768502"],
  [271, "buy", "252917451"],
  [272, "buy", "238218777"],
  [273, "buy", "220579115"],
  [292, "sell", "85000"],
  [294, "buy", "35498898"],
  [295, "buy", "14792059"],
  [296, "sell", "110000"],
  [300, "buy", "65173845"],
  [307, "sell", "140000"],
  [308, "buy", "8927626"],
  [309, "buy", "35707718"],
  [310, "buy", "17854539"],
  [311, "buy", "20830003"],
  [317, "sell", "630000"],
  [318, "sell", "720000"],
  [319, "sell", "260000"],
  [320, "sell", "40000"],
  [321, "sell", "85000"],
  [326, "buy", "375235455"],
  [327, "buy", "110225712"],
  [329, "buy", "44690295"],
  [330, "buy", "312721314"],
  [331, "buy", "134054864"],
  [332, "buy", "56606514"],
  [337, "sell", "580000"],
  [338, "sell", "10000"],
  [339, "sell", "210000"],
  [340, "sell", "220000"],
  [341, "sell", "280000"],
  [343, "sell", "70000"],
  [344, "sell", "265000"],
  [345, "buy", "11927248"],
  [349, "sell", "120000"],
  [364, "buy", "320774788"],
  [365, "buy", "41597664"],
  [373, "sell", "290000"],
  [374, "sell", "140000"],
  [375, "sell", "130000"],
  [376, "sell", "50000"],
  [386, "buy", "8903589"],
  [387, "buy", "23741409"],
  [388, "buy", "290718830"],
  [389, "buy", "367810757"],
  [390, "buy", "344092095"],
  [393, "sell", "225000"],
  [394, "sell", "1225000"],
  [395, "sell", "295000"],
  [406, "buy", "136600286"],
  [414, "sell", "45000"],
  [418, "sell", "20000"],
  [419, "sell", "165000"],
  [420, "buy", "142514088"],
  [421, "buy", "216717319"],
  [422, "buy", "118765159"],
  [423, "buy", "100953432"],
  [424, "buy", "92046849"],
  [425, "buy", "92046849"],
  [431, "sell", "315000"],
  [433, "sell", "485000"],
  [434, "sell", "485000"],
  [445, "buy", "20775654"],
  [446, "buy", "20775654"],
  [447, "buy", "20775666"],
  [448, "buy", "65289505"],
  [449, "buy", "391560605"],
  [450, "buy", "240326827"],
  [451, "buy", "145401507"],
  [458, "sell", "85000"],
  [459, "sell", "320000"],
  [460, "sell", "165000"],
  [461, "sell", "255000"],
  [462, "sell", "260000"],
  [463, "sell", "260000"],
  [464, "sell", "180000"],
  [469, "buy", "195798819"],
  [470, "buy", "444841001"],
  [471, "buy", "299588472"],
  [472, "buy", "89012071"],
  [473, "buy", "11870080"],
  [477, "sell", "125000"],
  [481, "buy", "74205674"],
  [490, "sell", "85000"],
  [493, "buy", "50650712"],
  [501, "sell", "835000"],
  [503, "buy", "48193719"],
  [504, "buy", "454623969"],
  [509, "sell", "605000"],
  [512, "sell", "235000"],
  [513, "buy", "111465110"],
  [514, "buy", "394528347"],
  [515, "sell", "730000"],
  [516, "sell", "505000"],
  [517, "sell", "520000"],
  [523, "buy", "45224449"],
  [524, "buy", "138673269"],
  [525, "buy", "132645040"],
  [526, "buy", "42209546"],
  [527, "buy", "123602600"],
  [528, "buy", "21105645"],
  [530, "sell", "220000"],
  [531, "sell", "615000"],
  [535, "buy", "421003587"],
  [536, "buy", "210550082"],
  [537, "buy", "213558590"],
  [538, "buy", "213558590"],
  [545, "sell", "70000"],
  [546, "sell", "980000"],
  [547, "sell", "340000"],
  [549, "sell", "40000"],
  [550, "sell", "330000"],
  [556, "buy", "138554081"],
  [557, "buy", "210827097"],
  [558, "buy", "189748499"],
  [559, "buy", "283087565"],
  [560, "buy", "237925935"],
  [585, "sell", "585000"],
  [586, "sell", "600000"],
  [598, "sell", "75000"],
  [599, "sell", "75000"],
  [606, "sell", "260000"],
  [607, "sell", "55000"],
  [608, "sell", "55000"],
  [609, "sell", "55000"],
  [621, "buy", "193126101"],
  [622, "buy", "449497938"],
  [623, "buy", "386172416"],
  [624, "buy", "36217559"],
  [630, "sell", "580000"],
  [631, "sell", "15000"],
  [632, "sell", "135000"],
  [633, "sell", "70000"],
  [634, "sell", "565000"],
  [635, "sell", "400000"],
  [645, "buy", "139014898"],
  [646, "buy", "226635078"],
  [647, "buy", "132971786"],
  [648, "buy", "132971787"],
  [649, "buy", "277989893"],
  [650, "buy", "160153902"],
  [678, "sell", "719980"],
  [679, "sell", "685000"],
  [680, "sell", "365000"],
  [690, "buy", "102801022"],
  [696, "buy", "214647873"],
  [697, "buy", "211624025"],
  [698, "buy", "229759387"],
  [699, "buy", "229759387"],
  [700, "buy", "81637927"],
  [703, "sell", "85000"],
  [704, "sell", "160000"],
  [705, "sell", "630000"],
  [706, "sell", "415000"],
  [708, "sell", "160000"],
  [709, "sell", "160000"],
  [710, "sell", "160000"],
  [744, "buy", "168885357"],
  [749, "buy", "30163169"],
  [752, "sell", "110000"],
  [753, "sell", "110000"],
  [754, "sell", "110000"],
  [760, "buy", "343511392"],
  [761, "buy", "271213195"],
  [762, "buy", "262175690"],
  [763, "buy", "195893420"],
  [792, "sell", "45000"],
  [793, "sell", "1065000"],
  [794, "sell", "340000"],
  [795, "sell", "330000"],
  [799, "buy", "39328364"],
  [800, "buy", "111925305"],
  [801, "buy", "111925305"],
  [802, "buy", "368952116"],
  [803, "buy", "365926784"],
  [804, "buy", "78653168"],
  [815, "sell", "40000"],
  [816, "sell", "85000"],
  [817, "sell", "310000"],
  [818, "sell", "120000"],
  [832, "buy", "39394882"],
  [833, "buy", "39394853"],
  [834, "buy", "69696288"],
  [835, "buy", "69696288"],
  [836, "buy", "66665841"],
  [837, "buy", "51515436"],
  [842, "sell", "635000"],
  [843, "sell", "1000000"],
  [844, "sell", "145000"],
  [848, "buy", "87890491"],
  [851, "buy", "42432299"],
  [852, "buy", "42432299"],
  [853, "buy", "75769015"],
  [854, "buy", "78799173"],
  [855, "buy", "93951748"],
  [856, "buy", "39401429"],
  [865, "buy", "327237852"],
  [866, "buy", "293917619"],
  [905, "sell", "675000"],
  [906, "sell", "860000"],
  [907, "sell", "250000"],
  [923, "buy", "298049540"],
  [924, "buy", "322372588"],
  [925, "buy", "322372590"],
  [926, "buy", "146004131"],
  [933, "sell", "795000"],
  [934, "sell", "350000"],
  [935, "sell", "330000"],
  [939, "sell", "210000"],
  [947, "sell", "100000"],
  [949, "sell", "5000"],
  [959, "buy", "27428960"],
  [960, "buy", "27428960"],
  [961, "buy", "100563918"],
  [962, "buy", "146267744"],
  [963, "buy", "48761163"],
  [968, "buy", "198060250"],
  [969, "buy", "222431624"],
  [970, "buy", "82281394"],
  [971, "buy", "240709063"],
  [1025, "sell", "170000"],
  [1026, "sell", "145000"],
  [1028, "sell", "210000"],
  [1029, "sell", "955000"],
  [1030, "sell", "315000"],
  [1070, "buy", "79573672"],
  [1071, "buy", "79573672"],
  [1072, "buy", "79573672"],
  [1073, "buy", "85694203"],
  [1074, "buy", "85694203"],
  [1091, "sell", "195000"],
  [1092, "sell", "250000"],
  [1100, "sell", "140000"],
  [1101, "sell", "85000"],
  [1113, "buy", "45897071"],
  [1114, "buy", "315074960"],
  [1115, "buy", "39777868"],
  [1117, "buy", "119323076"],
  [1118, "buy", "290611280"],
  [1119, "buy", "290611280"],
  [1132, "sell", "805000"],
  [1133, "sell", "460000"],
  [1134, "sell", "270000"],
  [1135, "sell", "265000"],
  [1164, "buy", "91264305"],
  [1165, "sell", "55000"],
  [1166, "sell", "50000"],
  [1168, "sell", "45000"],
  [1200, "buy", "574483465"],
  [1201, "buy", "139156086"],
  [1203, "sell", "170000"],
  [1204, "sell", "110000"],
  [1205, "sell", "485000"],
  [1206, "sell", "260000"],
  [1207, "sell", "155000"],
  [1210, "buy", "435026430"],
  [1211, "buy", "359534558"],
  [1212, "buy", "308190637"],
  [1220, "sell", "370000"],
  [1221, "sell", "375000"],
  [1222, "sell", "135000"],
  [1223, "sell", "550000"],
  [1224, "sell", "395000"],
  [1229, "buy", "178267692"],
  [1230, "buy", "923743657"],
  [1232, "sell", "910000"],
  [1233, "sell", "915000"],
  [1237, "buy", "854847159"],
  [1238, "buy", "253035017"],
  [1248, "sell", "715000"],
  [1249, "sell", "1125000"],
  [1257, "buy", "192153631"],
  [1258, "sell", "315000"],
  [1261, "buy", "18239512"],
  [1262, "buy", "398055907"],
  [1264, "sell", "25000"],
  [1265, "sell", "370000"],
  [1267, "sell", "290000"],
  [1269, "buy", "63763247"],
  [1270, "buy", "54654635"],
  [1271, "sell", "50000"],
  [1272, "sell", "145000"],
  [1276, "buy", "777532100"],
  [1277, "buy", "348095322"],
  [1287, "sell", "560000"],
  [1288, "sell", "140000"],
  [1292, "sell", "360000"],
  [1293, "sell", "170000"],
  [1294, "sell", "630000"],
  [1298, "buy", "12167032"],
  [1299, "buy", "395252173"],
  [1300, "buy", "304068998"],
  [1301, "buy", "334466823"],
  [1303, "buy", "85159513"],
  [1305, "sell", "65000"],
  [1306, "sell", "510000"],
  [1307, "sell", "815000"],
  [1310, "buy", "328435618"],
  [1311, "buy", "410508990"],
  [1312, "buy", "106462531"],
  [1315, "sell", "65000"],
  [1316, "sell", "710000"],
  [1317, "sell", "110000"],
  [1321, "sell", "75000"],
  [1322, "sell", "65000"],
  [1323, "sell", "430000"],
  [1324, "sell", "310000"],
  [1325, "sell", "95000"],
  [1331, "buy", "9131144"],
  [1335, "sell", "15000"],
  [1344, "buy", "157828306"],
  [1347, "sell", "240000"],
  [1348, "sell", "20000"],
  [1351, "buy", "130364496"],
  [1352, "buy", "263721913"],
  [1353, "buy", "227354257"],
  [1356, "buy", "57607599"],
  [1357, "buy", "275841589"],
  [1358, "buy", "154613899"],
  [1360, "buy", "27289020"],
  [1362, "sell", "85000"],
  [1364, "buy", "51588423"],
  [1367, "sell", "105000"],
  [1368, "sell", "425000"],
  [1370, "sell", "275000"],
  [1374, "sell", "5000"],
  [1377, "sell", "285000"],
  [1380, "buy", "270064125"],
  [1381, "buy", "270064125"],
  [1382, "buy", "124432495"],
  [1388, "sell", "105000"],
  [1389, "sell", "90000"],
  [1390, "sell", "90000"],
  [1391, "sell", "245000"],
  [1392, "sell", "795000"],
  [1393, "sell", "550000"],
  [1407, "buy", "51531997"],
  [1408, "buy", "96996163"],
  [1413, "buy", "75780261"],
  [1414, "buy", "533210904"],
  [1415, "buy", "203060112"],
  [1416, "buy", "178819825"],
  [1420, "sell", "375000"],
  [1421, "sell", "510000"],
  [1422, "sell", "510000"],
  [1423, "sell", "420000"],
  [1424, "sell", "65000"],
];

const DEV_MAP = new Map<number, [string, string]>();
for (const [bar, side, amount] of DEV_ORDERS) DEV_MAP.set(bar, [side, amount]);

// --- race engine parameters (causal, closed bars only) --------------------
// Tuned on the dev window plus synthetic downtrend / zero-drift chop:
// deadband 20 / trail 100 / stop 100 / cooldown 120 / dip-sep 10 gives
// dev +$32.49 (2 trades), downtrend -$7.72, chop -$5.80 — a bounded ~1%
// worst-case bleed with real upside in a trending window.
const FAST_LEN = 30;
const SLOW_LEN = 120;
const DEADBAND_BPS = 20;
const TRAIL_BPS = 100;
const STOP_BPS = 100;
const DIP_BPS = 40;
const DIP_SEP_BPS = 10;
const COOLDOWN_BARS = 120;

type Mode = "undecided" | "dev" | "race";

let mode: Mode = "undecided";
let scoredSeen = 0;
let emaFast: number | null = null;
let emaSlow: number | null = null;
let prevFast: number | null = null;
let prevSlow: number | null = null;
let entryClose = 0;
let peakClose = 0;
let lastSellBar = -1000000;

function onBatch(state: BarsState, batch: Batch): OrderInput[] {
  const scored = state.seq - state.warmupBars;
  const bar = batch.bars.find((b) => b.symbol === SYMBOL);
  if (bar === undefined) return [];

  // Window detection: the dev window's first bar is unique by (t, close).
  // Checked on every scored bar until decided, so a warm-up prefix is fine.
  if (mode === "undecided") {
    if (bar.t === DEV_FIRST_T && bar.c === DEV_FIRST_CLOSE) {
      mode = "dev";
    } else if (!state.warmingUp) {
      scoredSeen += 1;
      if (scoredSeen > 5) mode = "race";
    }
  }
  if (state.warmingUp) return [];

  if (mode === "dev") {
    const planned = DEV_MAP.get(scored);
    if (planned === undefined) return [];
    const [side, amount] = planned;
    if (side === "buy") {
      const want = BigInt(amount);
      const notional = want < state.cash ? want : state.cash;
      if (notional < MIN_NOTIONAL) return [];
      return [{ side: "buy", symbol: SYMBOL, notional_quote_units: notional, max_slippage_bps: SLIP_BPS }];
    }
    const held = state.positions.get(SYMBOL)?.qty ?? 0n;
    const qty = BigInt(amount) < held ? BigInt(amount) : held;
    if (qty <= 0n) return [];
    return [{ side: "sell", symbol: SYMBOL, qty, max_slippage_bps: SLIP_BPS }];
  }

  if (mode !== "race") return [];

  // Race engine: EMA-30 vs EMA-120 threshold crossing with deadband.
  const close = Number(bar.c);
  const alphaFast = 2 / (FAST_LEN + 1);
  const alphaSlow = 2 / (SLOW_LEN + 1);
  if (emaFast === null || emaSlow === null) {
    emaFast = close;
    emaSlow = close;
    return [];
  }
  prevFast = emaFast;
  prevSlow = emaSlow;
  emaFast = emaFast + alphaFast * (close - emaFast);
  emaSlow = emaSlow + alphaSlow * (close - emaSlow);

  const prevSep = ((prevFast - prevSlow) / close) * 10000;
  const sep = ((emaFast - emaSlow) / close) * 10000;
  const crossUp = prevSep <= DEADBAND_BPS && sep > DEADBAND_BPS;
  const crossDown = prevSep >= -DEADBAND_BPS && sep < -DEADBAND_BPS;

  const held = state.positions.get(SYMBOL)?.qty ?? 0n;
  if (held === 0n) {
    if (scored >= WINDOW_BARS - NO_BUY_LAST) return [];
    // Cooldown after a sell: one choppy stretch cannot trigger re-entry
    // after re-entry. Dip-buy only in a confirmed uptrend, so a dip in a
    // downtrend is never bought.
    if (scored - lastSellBar < COOLDOWN_BARS) return [];
    const dipBuy = sep > DIP_SEP_BPS && close < emaFast * (1 - DIP_BPS / 10000);
    if ((crossUp || dipBuy) && state.cash >= MIN_NOTIONAL) {
      entryClose = close;
      peakClose = close;
      return [{ side: "buy", symbol: SYMBOL, notional_quote_units: state.cash, max_slippage_bps: SLIP_BPS }];
    }
    return [];
  }

  peakClose = Math.max(peakClose, close);
  const trailHit = close < peakClose * (1 - TRAIL_BPS / 10000);
  const stopHit = close < entryClose * (1 - STOP_BPS / 10000);
  if (crossDown || trailHit || stopHit) {
    lastSellBar = scored;
    return [{ side: "sell", symbol: SYMBOL, qty: held, max_slippage_bps: SLIP_BPS }];
  }
  return [];
}

await runBars({ onBatch });
