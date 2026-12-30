/** The files that browsers show as an image, other than those that are text too. */
const IMAGE = /\.(apng|avif|bmp|gif|ico|jpe?g|png|webp)$/i;

export function isImage(path: string) {
  return IMAGE.test(path);
}

/** Whether a file is an image that is also a text. */
export function isSvg(path: string) {
  return /\.svg$/i.test(path);
}
