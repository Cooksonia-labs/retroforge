// The city seen from high above at night: a grid of sodium-lit streets and
// scattered lit blocks, for windows that look down on it.
shader_type spatial;
render_mode unshaded, shadows_disabled;
#include "res://shaders/noise.gdshaderinc"
varying vec3 wp;
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
float line(float v, float period, float width) {
	float f = abs(fract(v / period) - 0.5) * period;
	return 1.0 - smoothstep(width * 0.3, width, f);
}
void fragment() {
	vec2 p = wp.xz;
	float streets = max(line(p.x + 7.0, 46.0, 2.2), line(p.y, 38.0, 2.2));
	float avenues = max(line(p.x, 190.0, 4.0), line(p.y + 40.0, 230.0, 4.0));
	vec2 cell = floor(p / 6.0);
	float lit = step(0.86, hash12(cell)) * (1.0 - streets);
	vec3 sodium = vec3(1.0, 0.55, 0.2);
	vec3 col = sodium * (streets * 0.9 + avenues * 1.6) + vec3(1.0, 0.85, 0.6) * lit * 0.5;
	ALBEDO = col * (0.5 + 0.5 * fbm(p * 0.01));
}
