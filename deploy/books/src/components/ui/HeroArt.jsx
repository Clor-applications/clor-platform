import teamIllustration from '../../assets/finance-team.svg';

export default function HeroArt({ className = '' }) {
  return (
    <img
      src={teamIllustration}
      alt=""
      aria-hidden="true"
      draggable="false"
      width="330"
      height="210"
      className={`pointer-events-none select-none object-contain ${className}`}
    />
  );
}
