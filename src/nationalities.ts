// ISO 3166-1 alpha-2, with XK for Kosovo.
// https://unstats.un.org/unsd/methodology/m49/overview/
// https://www.statcan.gc.ca/en/media/3216
const countryCodes = `
AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB
BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY
BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX
CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK
FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS
GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR
IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA
LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK
ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE
NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM
PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG
SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF
TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY
UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW
`.trim().split(/\s+/);

const regionNames = new Intl.DisplayNames('pt-PT', { type: 'region' });
const collator = new Intl.Collator('pt-PT');
const options = countryCodes
  .map((code) => ({ code, label: regionNames.of(code) ?? code }))
  .sort((first, second) => collator.compare(first.label, second.label));

function normalizeLabel(value: string) {
  return value.trim().normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-PT');
}

const codesByLabel = new Map(options.map(({ code, label }) => [normalizeLabel(label), code]));
// These demonyms were accepted by the original free-text profile field.
codesByLabel.set('portugues', 'PT');
codesByLabel.set('portuguesa', 'PT');
codesByLabel.set('brasileiro', 'BR');
codesByLabel.set('brasileira', 'BR');

export function getNationalityOptions() {
  return options;
}

export function getNationalityCode(value: string): string {
  const code = value.trim().toUpperCase();
  if (countryCodes.includes(code)) return code;
  return codesByLabel.get(normalizeLabel(value)) ?? '';
}
