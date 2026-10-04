/** Instruments supported by the built-in foundation plan. */
export type InstrumentKind =
  | 'place-marker'
  | 'rain-gauge'
  | 'measuring-line'
  | 'observation-frame'
  | 'irrigation-kit'
  | 'root-zone-probe'
  | 'erosion-stake'
  | 'feed-measure'
  | 'water-flow-kit'
  | 'pig-growth-line';
export type InstrumentStatus =
  'planned' | 'fabricated' | 'installed' | 'active' | 'damaged' | 'missing' | 'retired';

export type InstrumentPlanItem = {
  id: string;
  kind: InstrumentKind;
  title: string;
  purpose: string;
  fabrication: string;
  use: string;
  conditional?: string;
  guideUrl?: string;
  guideLabel?: string;
};

export type InstrumentObservation = {
  id: string;
  taskId: string;
  instrumentKind: InstrumentKind;
  place: string;
  status: InstrumentStatus;
  summary: string;
  occurredAt: string;
  recordedAt: string;
  reviewed: boolean;
};

export const instrumentFarmPlan = {
  id: 'instrument-farm-v1',
  title: 'Instrument the farm',
  goal: 'Build a small, maintainable set of local instruments that makes farm changes observable over time.',
  items: [
    {
      id: 'markers',
      kind: 'place-marker',
      title: 'Make durable place markers',
      purpose: 'Connect every task and observation to a locally meaningful place.',
      fabrication:
        'Use a straight locally available stake, weather-resistant label and a unique painted or carved identifier.',
      use: 'Keep the marker identifier visible in evidence photos.',
      guideUrl:
        'https://www.fao.org/fileadmin/templates/nr/kagera/Documents/LADA_manuals/part2_c.pdf',
      guideLabel: 'FAO field monitoring methods',
    },
    {
      id: 'rain',
      kind: 'rain-gauge',
      title: 'Make and install a rain gauge',
      purpose: 'Record rainfall at the farm instead of relying on general regional conditions.',
      fabrication:
        'Use a straight-sided transparent container, a stable holder and a locally checked measuring scale.',
      use: 'Read after rain at a consistent time, photograph the level, then empty it.',
      guideUrl:
        'https://www.weather.gov/media/hun/outreach/kids/Weather_Activity_Pack_singles.pdf#page=3',
      guideLabel: 'Rain-gauge instructions · page 3',
    },
    {
      id: 'line',
      kind: 'measuring-line',
      title: 'Make a measuring line and observation frame',
      purpose: 'Repeat plant establishment and ground-cover checks in comparable areas.',
      fabrication:
        'Mark a durable rope at known intervals and make a fixed-size square frame from straight sticks or wire.',
      use: 'Record the marker, line position and frame position in the voice report and photos.',
      guideUrl:
        'https://www.fao.org/fileadmin/templates/nr/kagera/Documents/LADA_manuals/part2_c.pdf',
      guideLabel: 'FAO quadrat and line-transect method',
    },
    {
      id: 'irrigation',
      kind: 'irrigation-kit',
      title: 'Calibrate the manual irrigation kit',
      purpose: 'Make manual watering repeatable wherever a crop or trial plot is irrigated.',
      fabrication:
        'Use the farm bucket or jerrycan, mark known volumes, and pair it with a phone timer.',
      use: 'Record the crop, place, containers and elapsed time for each watering task.',
      guideUrl: 'https://www.nrcs.usda.gov/sites/default/files/2023-01/7385.pdf',
      guideLabel: 'USDA irrigation water management guide',
    },
    {
      id: 'probe',
      kind: 'root-zone-probe',
      title: 'Make a marked soil-wetness sampling rod',
      purpose: 'Compare soil wetness at repeatable depths in crop rows or trial plots.',
      fabrication:
        'Mark depth intervals on a clean narrow rod or locally available soil-sampling tool.',
      use: 'Use at the same marked crop locations and report depth, soil feel and visible crop condition by voice.',
      guideUrl: 'https://nrcspad.sc.egov.usda.gov/distributionCenter/product.aspx?ProductID=199',
      guideLabel: 'USDA soil moisture by feel and appearance',
    },
    {
      id: 'erosion',
      kind: 'erosion-stake',
      title: 'Install erosion monitoring stakes',
      purpose: 'Make soil movement visible where runoff or slope makes erosion likely.',
      fabrication: 'Use durable marked stakes and a fixed photo position.',
      use: 'Photograph the exposed mark from the same position after heavy rain.',
      conditional: 'Only at places where runoff, slope or soil loss is visible.',
      guideUrl: 'https://www.nrcs.usda.gov/plantmaterials/idpmcpu116.pdf',
      guideLabel: 'Erosion-pin method · section 5.1',
    },
  ] satisfies InstrumentPlanItem[],
} as const;

const piggeryInstrumentItems = [
  {
    id: 'pig-feed-measure',
    kind: 'feed-measure',
    title: 'Calibrate a pig feed measure',
    purpose: 'Make the amount offered to each pig group repeatable and visible over time.',
    fabrication:
      'Use the usual dry scoop or container. Check it once against a trusted scale for each feed used, then mark the fill line and feed name clearly.',
    use: 'Record the pen, pig group, number of marked measures offered and whether feed remained at the next check.',
    guideUrl: 'https://www.fao.org/4/s1250e/S1250E14.htm',
    guideLabel: 'FAO pig feed and water guidance',
  },
  {
    id: 'pig-water-flow',
    kind: 'water-flow-kit',
    title: 'Make a pig drinking-water flow kit',
    purpose: 'Detect blocked, slow or unreliable water delivery before it affects the pigs.',
    fabrication:
      'Mark known volumes on a clean bucket or jerrycan and pair it with the phone timer. Do not use the kit as a drinking vessel.',
    use: 'At each drinking point, collect water for a fixed time and report the volume, flow time, cleanliness and pen by voice and photo.',
    guideUrl: 'https://www.gov.uk/government/publications/pigs-on-farm-welfare/caring-for-pigs',
    guideLabel: 'Pig water and welfare guidance',
  },
  {
    id: 'pig-growth-line',
    kind: 'pig-growth-line',
    title: 'Make a repeatable pig growth measuring line',
    purpose:
      'Track changes in heart girth and body length without pretending they are a scale weight.',
    fabrication:
      'Mark a non-stretch cord against a trusted ruler or tape and label it for pig measurement only. Replace it if it stretches or its marks become unclear.',
    use: 'Measure the same identified pig or group sample in the same way and record the raw girth and length. Keep health and body-condition concerns for human review.',
    guideUrl: 'https://www.gov.uk/government/publications/pigs-on-farm-welfare/caring-for-pigs',
    guideLabel: 'Pig monitoring and body-condition guidance',
  },
] satisfies InstrumentPlanItem[];

type FarmProductionContext = {
  crops?: Array<string | { name: string }>;
  livestock?: { type: string; identifier?: string }[];
};

export function instrumentFarmPlanFor(
  context?: FarmProductionContext,
): Omit<typeof instrumentFarmPlan, 'items'> & { items: InstrumentPlanItem[] } {
  const livestockText = (context?.livestock || [])
    .map((group) => `${group.type} ${group.identifier || ''}`)
    .join(' ');
  const hasPigs = /\b(pig|pigs|piggery|swine)\b/i.test(livestockText);
  const hasCrops = Boolean(
    context?.crops?.some((crop) => (typeof crop === 'string' ? crop : crop.name).trim()),
  );
  const isPiggeryOnly = hasPigs && !hasCrops;
  const commonItems: InstrumentPlanItem[] = instrumentFarmPlan.items.filter((item) =>
    isPiggeryOnly ? ['markers', 'rain'].includes(item.id) : true,
  );

  return {
    ...instrumentFarmPlan,
    items: hasPigs ? [...commonItems, ...piggeryInstrumentItems] : commonItems,
  };
}

export function planProgress(
  observations: InstrumentObservation[],
  items: readonly InstrumentPlanItem[] = instrumentFarmPlan.items,
) {
  const includedKinds = new Set(items.map((item) => item.kind));
  const established = new Set(
    observations
      .filter(
        (o) =>
          o.reviewed &&
          ['installed', 'active'].includes(o.status) &&
          includedKinds.has(o.instrumentKind),
      )
      .map((o) => o.instrumentKind),
  );
  return items.length ? Math.round((established.size / items.length) * 100) : 0;
}
