// The three moving backgrounds, one for each page.
const head = `precision highp float;uniform vec2 resolution;uniform float time;`;
export const home = head + `
float random(float x){return fract(sin(x)*1e4);}
void main(){
  vec2 uv=(gl_FragCoord.xy*2.-resolution)/min(resolution.x,resolution.y);
  uv=vec2(floor(uv.x*64.)/64.,floor(uv.y*128.)/128.);
  float t=time*.06+random(uv.x)*.4;
  vec3 c=vec3(0.);
  for(int j=0;j<3;j++)for(int i=0;i<5;i++)
    c[j]+=.0008*float(i*i)/abs(fract(t-.01*float(j)+float(i)*.01)-length(uv));
  // Softer in the middle so the headline stays readable.
  gl_FragColor=vec4(min(c.bgr,1.)*mix(.42,1.,smoothstep(.15,1.1,length(uv))),1.);
}`;
export const features = head + `
void main(){
  vec2 uv=(gl_FragCoord.xy*2.-resolution)/min(resolution.x,resolution.y);
  float t=time*.05;vec3 c=vec3(0.);
  for(int j=0;j<3;j++)for(int i=0;i<5;i++)
    c[j]+=.002*float(i*i)/abs(fract(t-.01*float(j)+float(i)*.01)*5.-length(uv)+mod(uv.x+uv.y,.2));
  vec3 base=vec3(.105,.175,.255);
  gl_FragColor=vec4(base+min(c,1.)*(1.-base),1.);
}`;
export const guide = head + `
void main(){
  vec2 uv=(gl_FragCoord.xy*2.-resolution)/min(resolution.x,resolution.y);
  float t=time*.075;vec3 light=vec3(0.);
  for(int i=0;i<7;i++){
    float f=float(i);
    float wave=-.92+f*.145+.26*sin(uv.x*1.1+t+f*.18)+.16*uv.x*uv.x+.045*sin(uv.x*3.1-t*.7+f*.3);
    float d=uv.y-wave;
    float envelope=.62+.38*sin(uv.x*.75+f*.7+t*.4);
    vec3 spectral=vec3(exp(-abs(d-.018)*55.),exp(-abs(d)*63.),exp(-abs(d+.026)*48.));
    vec3 glow=mix(vec3(.16,.38,.85),vec3(.88,.40,.16),.5+.5*sin(uv.x*1.5+f*.7+t*.35));
    light+=(spectral*.68+glow*exp(-abs(d)*8.)*.25+exp(-d*d*7200.)*.19)*envelope;
  }
  vec2 q=uv*vec2(.75,1.05);
  light*=1.-.52*exp(-dot(q,q)*1.7);
  light=1.-exp(-light*1.35);
  vec3 base=vec3(.18,.125,.23);
  gl_FragColor=vec4(base+light*(1.-.25*smoothstep(.7,2.5,length(uv)))*(1.-base),1.);
}`;
