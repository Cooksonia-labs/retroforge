// Packed snow with a faint glitter, drifts, and darker tracks where it has
// been walked or driven. `scroll` slides the pattern under a moving train.
shader_type spatial;
#include "res://shaders/noise.gdshaderinc"
uniform vec3 base : source_color = vec3(0.82, 0.85, 0.9);
uniform vec2 scroll = vec2(0.0);
uniform float tracks = 0.4;
varying vec3 wp;
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
void fragment() {
	vec2 p = wp.xz + scroll;
	float drift = fbm(p * 0.25);
	float grain = vnoise(p * 40.0);
	float rut = tracks * smoothstep(0.55, 0.75, fbm(vec2(p.x * 0.05, p.y * 1.6)));
	vec3 col = base * (0.86 + 0.18 * drift) * (1.0 - 0.25 * rut);
	ALBEDO = col;
	ROUGHNESS = 0.62 - 0.25 * step(0.985, grain);
	SPECULAR = 0.5 + 0.5 * step(0.985, grain);
	SSS_STRENGTH = 0.25;
}
