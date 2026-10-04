import { useEffect, useState } from 'react';

export function EvidenceGallery({
  images,
  label = 'Evidence photo',
}: {
  images: string[];
  label?: string;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  useEffect(() => {
    if (activeIndex === null) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setActiveIndex(null);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [activeIndex]);

  if (images.length === 0) return null;

  return (
    <>
      <div className="evidence-thumbnails" aria-label="Image evidence">
        {images.map((image, index) => (
          <button
            type="button"
            className="evidence-thumbnail"
            key={`${image}-${index}`}
            onClick={() => setActiveIndex(index)}
            aria-label={`Open ${label.toLowerCase()} ${index + 1} of ${images.length}`}
          >
            <img src={image} alt={`${label} ${index + 1}`} />
          </button>
        ))}
      </div>
      {activeIndex !== null && (
        <div
          className="evidence-viewer"
          role="dialog"
          aria-modal="true"
          aria-label="Image evidence viewer"
        >
          <button
            type="button"
            className="evidence-viewer-close"
            onClick={() => setActiveIndex(null)}
            aria-label="Close image evidence"
          >
            ×
          </button>
          <figure>
            <img src={images[activeIndex]} alt={`${label} ${activeIndex + 1}`} />
            <figcaption>
              {label} {activeIndex + 1} of {images.length}
            </figcaption>
          </figure>
        </div>
      )}
    </>
  );
}
