import type { Setup } from './types.js';
import { localDateInputValue } from '../features/onboarding/date.js';

export const initialSetup: Setup = {
  planner: '',
  operator: '',
  operatorLanguage: 'Chichewa',
  farm: '',
  location: '',
  useLocation: false,
  water: [],
  date: localDateInputValue(),
  crops: [],
  livestock: [],
  goal: '',
  places: [],
};
