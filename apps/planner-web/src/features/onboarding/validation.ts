import type { Setup, Step } from '../../app/types.js';

export function requiredSetupComplete(setup: Setup) {
  return Boolean(
    setup.planner.trim() &&
    setup.operator.trim() &&
    (setup.operatorLanguage || '').trim() &&
    setup.farm.trim() &&
    setup.location.trim(),
  );
}

export function canContinueOnboarding(step: Step, setup: Setup) {
  if (step === 'people')
    return Boolean(
      setup.planner.trim() && setup.operator.trim() && (setup.operatorLanguage || '').trim(),
    );
  if (step === 'farm') return Boolean(setup.farm.trim() && setup.location.trim());
  if (step === 'crops')
    return Boolean(
      setup.crops.some((crop) => crop.name.trim()) ||
      setup.livestock.some((group) => group.type.trim()),
    );
  if (step === 'season') return Boolean(setup.goal.trim());
  if (step === 'places') return setup.places.some((place) => Boolean(place.trim()));
  if (step === 'finish') return requiredSetupComplete(setup);
  return false;
}

export function onboardingRequirement(step: Step) {
  if (step === 'people') return 'Enter the planner and operator names and choose a language.';
  if (step === 'farm') return 'Enter a farm name and add or select its location to continue.';
  if (step === 'finish') return 'Complete the required people and farm steps first.';
  return '';
}
