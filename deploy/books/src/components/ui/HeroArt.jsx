import ledgerIllustration from '../../assets/ledger-and-calculator.webp';

export default function HeroArt({ className = '' }) {
  return (
    <img
      src={ledgerIllustration}
      alt=""
      aria-hidden="true"
      draggable="false"
      width="720"
      height="480"
      className={`pointer-events-none select-none object-contain ${className}`}
    />
  );
}
