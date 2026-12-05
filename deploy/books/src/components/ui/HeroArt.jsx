import teamIllustration from '../../assets/finance-colleagues.webp';

export default function HeroArt({ className = '' }) {
  return (
    <img
      src={teamIllustration}
      alt=""
      aria-hidden="true"
      draggable="false"
      width="720"
      height="480"
      className={`pointer-events-none select-none object-contain ${className}`}
    />
  );
}
