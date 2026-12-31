// Distances are visual hints, never a claim about bytes received. Keep the
// last few pixels for the selected tab's real network completion callback.
const timeline = [
  [0,0], [75,.135], [175,.285], [310,.44], [500,.57], [770,.67],
  [1110,.74], [1700,.80], [2800,.86], [4700,.9], [8500,.93], [14000,.946]
];
export function distance(points, time) {
  for (let i=1;i<points.length;i++) {
    const [end,to]=points[i], [start,from]=points[i-1];
    if (time<=end) return from+(to-from)*Math.max(0,(time-start)/(end-start));
  }
  return points.at(-1)[1];
}
function frames(points) {
  const end=points.at(-1)[0];
  return points.map(([t,x])=>({offset:t/end,transform:"scaleX("+x+")"}));
}
export function attachProgress(win,el) {
  let phase="", motion=null, points=timeline, start=0, hint=0, frame=0, delay=0, pulse=0;
  const animate=()=>win.document.documentElement.hasAttribute("vesper-motion");
  const setPhase=name=>{phase=name;el.className=name;};
  function stop() {
    motion?.cancel();
    motion=null;
    win.clearTimeout(delay);
    win.clearTimeout(pulse);
    win.cancelAnimationFrame(frame);
    frame=delay=pulse=0;
  }
  function hide() {
    stop();setPhase("");
    el.style.transform="scaleX(0)";
  }
  function run(steps) {
    motion?.cancel();
    points=steps;
    motion=el.animate(frames(points),{duration:steps.at(-1)[0],fill:"both"});
  }
  function show(restart=false) {
    if (phase==="moving" && !restart && !delay) return;
    stop();
    start=win.performance.now(); hint=0;
    setPhase("moving");
    el.style.transform="scaleX(1)";
    if (animate()) run(timeline);
  }
  function bytes(total,max) {
    if (phase!=="moving" || !motion || delay || !(max>0 && total>0)) return;
    hint=Math.max(hint,Math.min(.92,.9*total/max));
    if (frame) return;
    frame=win.requestAnimationFrame(()=>{
      frame=0;
      if (!motion || phase!=="moving" || delay) return;
      const at=distance(points,motion.currentTime ?? 0);
      if (hint-at<.08) return;
      // Faster transfers may lead the curve. Ease to that point instead
      // of jumping or starting over on each progress notification.
      const next=Math.max(hint,distance(points,(motion.currentTime ?? 0)+215));
      run([[0,at],[115,at+(next-at)*.72],[230,next],[1600,next+(.951-next)*.61],[7800,.951]]);
    });
  }
  function finish(switched=false) {
    if (switched || !animate()) { hide();return; }
    if (phase!=="moving" || delay) return;
    delay=win.setTimeout(()=>{
      delay=0;
      if (!animate() || !motion) { hide(); return; }
      const at=distance(points,motion.currentTime ?? 0);
      setPhase("complete");
      run([[0,at],[120,at+(1-at)*.77],[222,at+(1-at)*.973],[295,1]]);
      pulse=win.setTimeout(()=>{
        motion?.cancel();
        motion=null;
        setPhase("done");
      },300);
    },Math.max(0,175-(win.performance.now()-start)));
  }
  function updateMotion() {
    if (!animate() && motion) {
      const active=phase==="moving" && !delay;
      hide();
      if (active) show();
    }
  }
  return {show,finish,bytes,updateMotion,destroy:hide};
}
