/**
 * The gestures an interaction fixture's steps are made of, each one a thing a user does to a
 * component. `expand` (a tree) and `input` (media) come with the components that have them.
 */
export const INTERACTION_KINDS = [
  'click',
  'fill',
  'submit',
  'choose',
  'confirm',
  'page',
  'sort',
] as const;
