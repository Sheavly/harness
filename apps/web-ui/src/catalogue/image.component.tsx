import { safeText } from '@sheavly/protocol/view/view-text-safe.utils';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import { useCheckedImage } from '../images/checked-image.helper.js';
import { LOADING_WORDS, REFUSAL_WORDS } from '../images/images.constants.js';
import { imageSizeOf } from './look.utils.js';

/**
 * The `image` component. Its description is always drawn, in words: as the caption of the picture
 * once the picture is there, and as plain text with a line that says why not before that (it is on
 * its way, the loader failed, or the file is not an image the page shows). The picture is drawn
 * only from a `blob:` address the page made itself from bytes it checked (`useCheckedImage`), with
 * the description as its alt, so a view cannot make the page load anything from anywhere. Its size
 * is a word for the stylesheet.
 */
export function Image(props: ReactCatalogueProps<ViewComponentOf<'image'>>) {
  const { component } = props;
  const state = useCheckedImage(component.attachment);
  const description = safeText(component.alt);
  const size = imageSizeOf(component.size);

  if (state.status === 'ready') {
    return (
      <figure className="sw-image" data-size={size} data-state="ready">
        <img className="sw-image-picture" alt={description} src={state.url} decoding="async" />
        <figcaption>{description}</figcaption>
      </figure>
    );
  }

  return (
    <div className="sw-image" data-size={size} data-state={state.status}>
      <p className="sw-image-description">{description}</p>
      <p className="sw-image-state">
        {state.status === 'loading' ? LOADING_WORDS : `not shown: ${REFUSAL_WORDS[state.reason]}`}
      </p>
    </div>
  );
}
