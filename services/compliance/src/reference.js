/**
 * GLOBAL TRADE MANAGEMENT reference data.
 * In the real world these come from customs tariff schedules, OFAC/EU/UN
 * sanctions lists and carrier tariffs. Here they are curated samples that are
 * realistic enough to demonstrate the domain end-to-end.
 */

// Harmonized System (HS) tariff classification — chapter/heading samples.
const HS_CODES = {
  '0901.21': { description: 'Coffee, roasted, not decaffeinated', baseDuty: 0.0 },
  '1806.32': { description: 'Chocolate, filled, in blocks/bars', baseDuty: 0.05 },
  '6109.10': { description: 'T-shirts, knitted, of cotton', baseDuty: 0.12 },
  '6403.99': { description: 'Footwear with leather uppers', baseDuty: 0.08 },
  '8471.30': { description: 'Portable laptop computers', baseDuty: 0.0 },
  '8517.12': { description: 'Smartphones / cellular handsets', baseDuty: 0.0 },
  '8703.23': { description: 'Motor cars, 1500–3000cc', baseDuty: 0.1 },
  '8708.29': { description: 'Motor vehicle body parts', baseDuty: 0.045 },
  '9403.60': { description: 'Wooden furniture (other)', baseDuty: 0.0 },
  '3004.90': { description: 'Medicaments, packaged for retail', baseDuty: 0.0 },
  '2204.21': { description: 'Wine of fresh grapes, <=2L', baseDuty: 0.15 },
  '7308.90': { description: 'Structures of iron or steel', baseDuty: 0.065 },
};

// Country-level duty surcharges applied ON TOP of the HS base rate
// (stand-in for trade-remedy / anti-dumping / preferential adjustments).
const COUNTRY_DUTY_MODIFIER = {
  CN: 0.075, // additional tariff on selected origins
  IN: 0.01,
  DE: -0.02, // preferential (e.g. FTA) reduction
  FR: -0.02,
  US: 0.0,
  JP: -0.01,
  VN: 0.02,
  BR: 0.03,
};

// Import VAT / GST applied at destination on (customs value + duty).
const VAT_RATE = {
  US: 0.0, // no federal VAT
  DE: 0.19,
  FR: 0.2,
  GB: 0.2,
  IN: 0.18,
  JP: 0.1,
  BR: 0.17,
  AE: 0.05,
  SG: 0.09,
  AU: 0.1,
};

// Incoterms 2020 — who bears cost/risk for freight & insurance.
const INCOTERMS = {
  EXW: { name: 'Ex Works', freightBy: 'buyer', insuranceBy: 'buyer', note: 'Buyer bears all cost/risk from seller premises.' },
  FCA: { name: 'Free Carrier', freightBy: 'buyer', insuranceBy: 'buyer', note: 'Risk transfers when goods handed to carrier.' },
  FOB: { name: 'Free On Board', freightBy: 'buyer', insuranceBy: 'buyer', note: 'Seller loads on vessel; buyer takes over from the ship rail.' },
  CFR: { name: 'Cost and Freight', freightBy: 'seller', insuranceBy: 'buyer', note: 'Seller pays freight; risk passes at origin port.' },
  CIF: { name: 'Cost, Insurance and Freight', freightBy: 'seller', insuranceBy: 'seller', note: 'Seller pays freight + minimum insurance to destination port.' },
  DAP: { name: 'Delivered At Place', freightBy: 'seller', insuranceBy: 'seller', note: 'Seller delivers to named place, import duties on buyer.' },
  DDP: { name: 'Delivered Duty Paid', freightBy: 'seller', insuranceBy: 'seller', note: 'Seller bears everything incl. import duty & taxes.' },
};

// Denied / restricted parties (stand-in for OFAC SDN + consolidated lists).
const DENIED_PARTIES = [
  'Volga Dnepr Logistics',
  'Red Star Trading Co',
  'Pyongyang Metal Works',
  'Sanction Holdings Ltd',
  'Darkwater Freight',
];

// Embargoed / high-risk destinations and origins.
const SANCTIONED_COUNTRIES = ['KP', 'IR', 'SY', 'CU', 'RU'];

module.exports = {
  HS_CODES,
  COUNTRY_DUTY_MODIFIER,
  VAT_RATE,
  INCOTERMS,
  DENIED_PARTIES,
  SANCTIONED_COUNTRIES,
};
