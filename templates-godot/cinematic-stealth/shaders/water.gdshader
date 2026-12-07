// Harbour water: near-black, glossy, with layered moving swell in the normal
// so every lamp on the shore draws a broken streak across it.
shader_type spatial;
#include "res://shaders/noise.gdshaderinc"
uniform vec3 deep : source_color = vec3(0.01, 0.018, 0.022);
uniform float chop = 1.0;
varying vec3 wp;
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
float h(vec2 p) {
	return vnoise(p * 0.9 + TIME * vec2(0.08, 0.05)) * 0.6 + vnoise(p * 2.7 - TIME * vec2(0.05, 0.11)) * 0.3 + vnoise(p * 9.0 + TIME * 0.3) * 0.1;
}
void fragment() {
	vec2 p = wp.xz;
	float e = 0.05;
	float h0 = h(p);
	vec2 g = vec2(h(p + vec2(e, 0)) - h0, h(p + vec2(0, e)) - h0) / e * 0.08 * chop;
	vec3 nw = normalize(vec3(-g.x, 1.0, -g.y));
	NORMAL = normalize((VIEW_MATRIX * vec4(nw, 0.0)).xyz);
	ALBEDO = deep;
	ROUGHNESS = 0.04;
	METALLIC = 0.0;
	SPECULAR = 0.6;
}
