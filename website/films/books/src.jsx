import React from 'react';
import { AbsoluteFill, Audio, Composition, Easing, Img, Loop, OffthreadVideo, Sequence, interpolate, registerRoot, staticFile, useCurrentFrame } from 'remotion';

const cream = '#fff9e9', brass = '#deba7f';
const ease = (f, start, end, from, to) => interpolate(f,[start,end],[from,to],{extrapolateLeft:'clamp',extrapolateRight:'clamp',easing:Easing.bezier(.16,.74,.24,1)});
const position = (left,top) => ({position:'absolute',left,top});
const caps = {fontSize:23,fontWeight:650,letterSpacing:2,textTransform:'uppercase'};
function Logo({at=60}) { return <Img src={staticFile('clor-light.svg')} style={{...position(62,at),width:138}}/>; }
function Photo({end=false}) {
  const f=useCurrentFrame();
  return <AbsoluteFill style={{color:cream,justifyContent:'center',paddingLeft:68}}>
    <Img src={staticFile('showroom.jpg')} style={{position:'absolute',inset:0,width:'100%',height:'100%',objectFit:'cover',scale:ease(f,0,128,end?1.1:1,end?1.03:1.065)}}/>
    <AbsoluteFill style={{background:'linear-gradient(90deg,rgba(14,19,32,.92),rgba(14,19,32,.55) 47%,transparent 82%)'}}/>
    <Logo/>
    <div style={{position:'relative',marginTop:48,opacity:ease(f,0,12,.3,1),translate:'0 '+ease(f,0,24,26,0)+'px'}}>
      <div style={caps}>CLOR Books</div>
      <div style={{fontSize:87,lineHeight:1,letterSpacing:-5,fontWeight:570,marginTop:20}}>{end?'Your business.':'Month-end.'}<br/><em style={{fontFamily:'Georgia',color:'#f1cc87',fontWeight:400}}>{end?'Your books.':'What’s still open?'}</em></div>
      <div style={{fontSize:29,marginTop:25}}>{end?'For small businesses and their CA firms.':'A shop owner and a CA prepare to close the month.'}</div>
    </div>
  </AbsoluteFill>;
}
const shots = [
  {start:96, length:198, audience:'Small business · Collections', title:'Who still owes us?', figure:'₹6,800', detail:'still due from Mehta Interiors', copy:'A part-payment came in. Check the open balance before calling the customer.', asset:'customer-balance.webp', background:'#213b40'},
  {start:294, length:194, audience:'Small business · Payroll', title:'How much goes to the team?', figure:'₹4,21,680', detail:'net pay for 12 people', copy:'Review gross pay and deductions together before approving the pay run.', asset:'pay-run.mp4', background:'#203932'},
  {start:488, length:200, audience:'CA firm · Client access', title:'Which books can we open?', figure:'One company', detail:'with an agreed end date', copy:'The client grants access to named apps. Each accountant’s work appears under their own name in the audit log.', asset:'accountant-access.webp', background:'#2c2e49', side:true},
  {start:688, length:199, audience:'CA firm · Receipt review', title:'What actually reached the bank?', figure:'₹5,000', detail:'net into the account', copy:'Check the amount allocated and any tax deducted before comparing the receipt with the bank statement.', asset:'receipt.webp', background:'#26383e'},
];
function AppShot({shot}) {
  const frame = useCurrentFrame();
  const style = {width:'100%',display:'block'};
  return <AbsoluteFill style={{background:shot.background,color:cream,padding:'52px 64px'}}>
    <div style={{...caps,color:brass,fontSize:21}}>{shot.audience}</div>
    <div style={{fontSize:54,lineHeight:1.07,letterSpacing:-2,marginTop:12,fontWeight:590}}>{shot.title}</div>
    <div style={{...position(64,shot.side?226:167),width:shot.side?590:1152}}>
      <div style={{fontFamily:'Georgia',fontSize:shot.side?76:85,lineHeight:1.05,color:'#f3d8a7',letterSpacing:-3,opacity:ease(frame,0,15,.2,1)}}>{shot.figure}</div>
      <div style={{fontSize:32,marginTop:6}}>{shot.detail}</div>
      <div style={{fontSize:26,lineHeight:1.32,maxWidth:shot.side?540:1040,marginTop:18,color:'#e0e6e4'}}>{shot.copy}</div>
    </div>
    <div style={{...position(shot.side?780:64,shot.side?143:390),width:shot.side?408:1152,translate:'0 '+ease(frame,0,18,16,0)+'px'}}>
      <div style={{fontSize:18,color:'#e0e6e4',marginBottom:9}}>{shot.side?'Admin Centre · Accountant access':shot.asset==='pay-run.mp4'?'CLOR Payroll · Sample pay run':'CLOR Books · Sample company'}</div>
      <div style={{overflow:'hidden',borderRadius:8,background:'white'}}>
        {shot.asset.endsWith('.mp4') ? <OffthreadVideo muted src={staticFile('app/'+shot.asset)} style={style}/> : <Img src={staticFile('app/'+shot.asset)} style={style}/>}
      </div>
    </div>
  </AbsoluteFill>;
}
function Wipe() {
  const f=useCurrentFrame();return <AbsoluteFill style={{background:brass,transform:'skewX(-12deg) translateX('+interpolate(f,[0,10],[-125,125])+'%)'}}/>;
}
function Film() {const frame = useCurrentFrame(); return <AbsoluteFill style={{fontFamily:'Switzer, Arial, sans-serif',overflow:'hidden'}}>
  <style>{'@font-face{font-family:Switzer;src:url('+staticFile('switzer.woff2')+');font-weight:100 900}'}</style>
  <Sequence durationInFrames={96}><Photo/></Sequence>
  {shots.map(shot=><Sequence key={shot.start} from={shot.start} durationInFrames={shot.length}><AppShot shot={shot}/></Sequence>)}
  <Sequence from={887} durationInFrames={94}><Photo end/></Sequence>
  {[...shots.map(shot=>shot.start),887].map(cut=><Sequence key={cut} from={cut-5} durationInFrames={11}><Wipe/></Sequence>)}
  <Loop durationInFrames={546}><Audio src={staticFile('score.wav')} volume={0.5 * interpolate(frame,[937,980],[1,0],{extrapolateLeft:'clamp',extrapolateRight:'clamp'})}/></Loop>
</AbsoluteFill>}
registerRoot(()=> <Composition id="Books" component={Film} fps={30} width={1280} height={720} durationInFrames={981}/>);
