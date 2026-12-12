import type { CENSUS_FORMS } from './census-world.constants.js';

/** One of the forms `CENSUS_FORMS` lists. */
export type CensusForm = (typeof CENSUS_FORMS)[number];
