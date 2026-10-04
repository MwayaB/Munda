import type { CropGroup, LivestockGroup } from '../../app/types.js';

/** Minimum farm context required before task planning can begin. */
export type ReadinessInput = {
  crops?: readonly CropGroup[];
  goal?: string;
  places?: readonly string[];
  livestock: readonly LivestockGroup[];
};

export type SetupPrerequisite = 'crop or livestock' | 'season direction' | 'place';

export function getSetupReadiness(setup: ReadinessInput) {
  const missing: SetupPrerequisite[] = [];
  const hasCrops = setup.crops?.some((crop) => crop.name.trim().length > 0);
  const hasLivestock = setup.livestock?.some((group) => group.type.trim().length > 0);

  if (!hasCrops && !hasLivestock) {
    missing.push('crop or livestock');
  }
  if (!setup.goal?.trim()) missing.push('season direction');
  if (!setup.places?.some((value) => value.trim().length > 0)) missing.push('place');
  return { ready: missing.length === 0, missing };
}
