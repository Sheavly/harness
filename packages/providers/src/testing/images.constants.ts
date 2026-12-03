import type { ResolvedAttachment } from '@sheavly/core/attachment/attachment.types';

/**
 * Test-only: one tiny image per format an adapter sends, as the base64 a provider is given. The
 * PNG is a real 1x1 file; the others are the smallest well-known 1x1 files of their format. No
 * adapter decodes an image, so what the tests rely on is the media type and the exact string.
 */
export const IMAGE_FIXTURES = {
  png: {
    mediaType: 'image/png',
    name: 'shot.png',
    data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  },
  jpeg: {
    mediaType: 'image/jpeg',
    name: 'photo.jpg',
    data: '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  },
  gif: {
    mediaType: 'image/gif',
    name: 'dot.gif',
    data: 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  },
  webp: {
    mediaType: 'image/webp',
    name: 'pixel.webp',
    data: 'UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==',
  },
} satisfies Record<string, ResolvedAttachment>;
