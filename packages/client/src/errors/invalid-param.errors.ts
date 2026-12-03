/**
 * A path parameter of a request is not the id it must be, so no request was made: a value such as
 * `..` would otherwise be normalised out of its place in the URL and reach another route.
 */
export class InvalidParamError extends Error {
  override name = 'InvalidParamError';
  readonly route: string;
  readonly param: string;

  constructor(params: { route: string; param: string }) {
    const { route, param } = params;

    super(`The ${param} for ${route} is not a valid id, so no request was made`);
    this.route = route;
    this.param = param;
  }
}
