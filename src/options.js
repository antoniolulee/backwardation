import { newYorkDate } from './market-session.js';
import { americanValue, intrinsicValue, quoteDeviation, timeToExpiry } from './option-valuation.js';

const dialog = document.getElementById('options-dialog');
const title = document.getElementById('options-title');
const status = document.getElementById('options-session');
const valuation = document.getElementById('options-valuation');
const expirations = document.getElementById('options-expirations');
const navigation = document.getElementById('options-navigation');
const expirySelect = document.getElementById('options-expiry');
const usd = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
const modelUsd = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percentage = new Intl.NumberFormat('es-ES', { style: 'percent', maximumFractionDigits: 2 });
const signedPercentage = new Intl.NumberFormat('es-ES', { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const date = new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeZone: 'UTC' });
let currentRequest;

function node(tag, label = '', parent) {
  const element = document.createElement(tag);
  element.textContent = label;
  parent?.append(element);
  return element;
}

function quoteGroup(row, quote, side, moneyness, spot, strike, model) {
  const theoretical = quote && model ? americanValue({ ...model, spot, strike, side }) : null;
  for (const field of ['bid', 'ask']) {
    const value = quote?.[field];
    const cell = node('td', Number.isFinite(value) ? usd.format(value) : '—', row);
    cell.className = `options-${side}`;
    const difference = quoteDeviation(value, theoretical);
    const comparison = node('span', difference === null ? '—' : signedPercentage.format(difference), cell);
    comparison.className = 'option-deviation';
    comparison.title = difference === null
      ? 'El porcentaje requiere una cotización positiva y un valor teórico de al menos medio centavo'
      : 'Diferencia de esta cotización frente al valor teórico';
    if (difference !== null) comparison.dataset.direction = difference > 0 ? 'above' : difference < 0 ? 'below' : 'equal';
    if (!quote || !moneyness) continue;
    cell.dataset.moneyness = moneyness;
    if (field === (side === 'call' ? 'ask' : 'bid')) {
      node('span', moneyness, cell).className = 'options-tag';
    }
  }
  const value = node('td', theoretical === null ? '—' : modelUsd.format(theoretical), row);
  value.className = `options-${side} options-theoretical`;
  if (quote && Number.isFinite(spot)) {
    node('span', `Intr. ${usd.format(intrinsicValue(spot, strike, side))}`, value).className = 'options-tag';
  }
}

function moneynessFor(strike, close, side) {
  if (!Number.isFinite(close)) return '';
  if (strike === close) return 'ATM';
  const inTheMoney = side === 'call' ? strike < close : strike > close;
  return inTheMoney ? 'ITM' : 'OTM';
}

function tableFor(expiry, strikes, close, model) {
  const column = node('section');
  column.className = 'options-column';
  const header = node('header', '', column);
  const heading = node('h3', date.format(new Date(expiry)), header);
  node('span', `${strikes.size} strikes`, header);
  heading.id = `options-expiry-${expiry}`;
  const strikeList = node('div', '', column);
  strikeList.className = 'options-strikes';
  strikeList.tabIndex = 0;
  strikeList.setAttribute('role', 'region');
  strikeList.setAttribute('aria-labelledby', heading.id);
  const table = node('table', '', strikeList);
  table.setAttribute('aria-labelledby', heading.id);
  const head = node('thead', '', table);
  const groups = head.insertRow();
  const fields = head.insertRow();
  for (const right of ['Call', 'Strike', 'Put']) {
    const heading = node('th', right, groups);
    if (right === 'Strike') {
      heading.rowSpan = 2;
      heading.scope = 'col';
      heading.className = 'options-strike';
      continue;
    }
    heading.className = `options-${right.toLowerCase()}`;
    heading.colSpan = 3;
    for (const quote of ['Bid', 'Ask', 'Teórico']) {
      const field = node('th', quote, fields);
      field.className = heading.className;
      field.scope = 'col';
      field.setAttribute('aria-label', `${right} ${quote}`);
    }
  }
  const body = node('tbody', '', table);
  for (const [strike, { C, P }] of [...strikes].sort(([a], [b]) => a - b)) {
    const row = body.insertRow();
    quoteGroup(row, C, 'call', moneynessFor(strike, close, 'call'), close, strike, model);
    const strikeCell = node('th', usd.format(strike), row);
    strikeCell.scope = 'row';
    strikeCell.className = 'options-strike';
    quoteGroup(row, P, 'put', moneynessFor(strike, close, 'put'), close, strike, model);
  }
  return column;
}

function groupByExpiration(contracts) {
  const groups = new Map();
  for (const { expiry, strike, right, bid, ask } of contracts) {
    if (!groups.has(expiry)) groups.set(expiry, new Map());
    const strikes = groups.get(expiry);
    if (!strikes.has(strike)) strikes.set(strike, {});
    strikes.get(strike)[right] = { bid, ask };
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b));
}

export async function openOptions(instrument, sample = false) {
  currentRequest?.abort();
  title.textContent = `Opciones · ${instrument}`;
  status.textContent = sample ? 'Cargando cotizaciones al cierre…' : 'No hay cotizaciones de opciones disponibles para este activo.';
  navigation.hidden = true;
  valuation.hidden = true;
  expirations.hidden = true;
  expirations.replaceChildren();
  dialog.showModal();
  if (!sample) return;

  const request = new AbortController();
  currentRequest = request;
  try {
    const response = await fetch('./data/options-sample.json', { signal: request.signal, cache: 'no-store' });
    if (!response.ok) throw new Error('Sample unavailable');
    const { session, source, contracts, underlyingClose, valuationInputs } = await response.json();
    if (request.signal.aborted) return;
    const today = newYorkDate(new Date());
    const active = contracts.filter(({ expiry }) => expiry >= today);
    const columns = groupByExpiration(active);
    if (!columns.length) {
      status.textContent = 'El archivo histórico no contiene vencimientos vigentes.';
      return;
    }
    const reference = Number.isFinite(underlyingClose) ? `SPY al cierre: ${usd.format(underlyingClose)} USD` : 'Sin cierre de referencia para clasificar ITM y OTM';
    status.textContent = `Cotizaciones históricas del ${date.format(new Date(session))} · ${reference} · ${columns.length} vencimientos vigentes en el archivo · ${source}`;
    const prompt = node('option', 'Selecciona una fecha');
    prompt.value = '';
    prompt.disabled = true;
    expirySelect.replaceChildren(prompt, ...columns.map(([expiry, strikes]) => {
      const option = node('option', `${date.format(new Date(expiry))} · ${strikes.size} strikes`);
      option.value = expiry;
      return option;
    }));
    expirySelect.selectedIndex = 0;
    const hasModelInputs = valuationInputs &&
      [valuationInputs.volatility, valuationInputs.rate, valuationInputs.dividendYield].every(Number.isFinite) &&
      valuationInputs.volatility > 0;
    if (hasModelInputs) {
      const { volatility, rate, dividendYield } = valuationInputs;
      valuation.textContent = `Modelo binomial · Vol. histórica de 60 sesiones: ${percentage.format(volatility)} · Tipo: ${percentage.format(rate)} · Dividendo est.: ${percentage.format(dividendYield)} · % de cada bid y ask frente al teórico`;
    } else {
      valuation.textContent = 'Sin parámetros históricos para calcular el valor teórico.';
    }
    valuation.hidden = false;
    expirations.append(...columns.map(([expiry, strikes]) => {
      const model = hasModelInputs ? { ...valuationInputs, time: timeToExpiry(session, expiry) } : null;
      return tableFor(expiry, strikes, underlyingClose, model);
    }));
    navigation.hidden = false;
    expirations.hidden = false;
    expirations.scrollLeft = 0;
  } catch {
    if (!request.signal.aborted) status.textContent = 'No se pudo cargar la muestra de cotizaciones.';
  }
}

expirySelect.addEventListener('change', () => {
  const column = expirations.children[expirySelect.selectedIndex - 1];
  if (!column) return;
  const offset = column.getBoundingClientRect().left - expirations.firstElementChild.getBoundingClientRect().left;
  expirations.scrollLeft = offset;
  expirySelect.selectedIndex = 0;
});
