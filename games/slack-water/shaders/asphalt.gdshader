// Wet night asphalt: patched surface, grit, standing water with rain rings.
// Puddles are near-mirrors so SSR picks up every lamp, which is most of the look.
shader_type spatial;
#include "res://shaders/noise.gdshaderinc"

uniform vec3 base_col : source_color = vec3(0.055, 0.055, 0.06);
uniform float puddle_amount : hint_range(0.0, 3.0) = 1.1;
uniform float scale = 1.0;
varying vec3 wp;

void vertex() {
	wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

float height(vec2 p) {
	return fbm(p * 7.0) * 0.6 + vnoise(p * 45.0) * 0.4;
}

float ripples(vec2 p, float t) {
	float r = 0.0;
	for (int k = 0; k < 3; k++) {
		vec2 cell = floor(p * 3.0 + float(k) * 0.37);
		vec2 f = fract(p * 3.0 + float(k) * 0.37);
		float h = hash12(cell + float(k) * 13.0);
		float ph = fract(t * 0.9 + h);
		vec2 c = vec2(hash12(cell + 3.1), hash12(cell + 7.7));
		float d = length(f - c);
		r += sin((d - ph * 0.5) * 60.0) * smoothstep(0.5, 0.0, abs(d - ph * 0.5) * 8.0) * (1.0 - ph);
	}
	return r;
}

void fragment() {
	vec2 p = wp.xz * scale;
	float patchy = fbm(p * 0.22 + 4.0);
	float grain = fbm(p * 3.0);
	float wetmask = fbm(p * 0.16 + vec2(3.1, 8.4));
	float puddle = smoothstep(0.62 - puddle_amount * 0.2, 0.66 - puddle_amount * 0.2, wetmask);
	vec3 col = base_col * (0.7 + 0.6 * grain);
	col = mix(col, col * 1.35 + vec3(0.01), smoothstep(0.55, 0.6, patchy)); // repair patches
	col *= mix(1.0, 0.55, puddle);
	ALBEDO = col;
	ROUGHNESS = mix(0.2 + 0.22 * grain, 0.02, puddle);
	SPECULAR = 0.5;

	float e = 0.004;
	float h0 = height(p);
	float hx = height(p + vec2(e, 0.0));
	float hz = height(p + vec2(0.0, e));
	vec2 g = vec2(hx - h0, hz - h0) / e * 0.004 * (1.0 - puddle);
	float rp = ripples(p, TIME) * puddle;
	float rpx = ripples(p + vec2(e, 0.0), TIME) * puddle;
	float rpz = ripples(p + vec2(0.0, e), TIME) * puddle;
	g += vec2(rpx - rp, rpz - rp) / e * 0.0006;
	vec3 nw = normalize(vec3(-g.x, 1.0, -g.y));
	NORMAL = normalize((VIEW_MATRIX * vec4(nw, 0.0)).xyz);
}
