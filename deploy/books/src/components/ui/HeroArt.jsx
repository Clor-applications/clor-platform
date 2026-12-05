import analyticsIllustration from '../../assets/financial-analytics.webp';

export default function HeroArt({ className = '' }) {
  return (
    <img
      src={analyticsIllustration}
      alt=""
      aria-hidden="true"
      draggable="false"
      width="960"
      height="679"
      className={`pointer-events-none select-none object-contain ${className}`}
    />
  );
}
