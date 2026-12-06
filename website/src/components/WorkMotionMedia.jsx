import WorkStage from "./WorkStage.jsx";

/*
 * The picture beside a piece of work. It used to be a photograph with a film
 * over it; since the futuristic direction (6 Dec 2026) it is the 3D work
 * stage, built in code from the story's own steps.
 */
export default function WorkMotionMedia({ slug, story, className }) {
  return (
    <div className={className}>
      <WorkStage slug={slug} steps={story.steps} />
    </div>
  );
}
