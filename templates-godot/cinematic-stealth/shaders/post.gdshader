// Lens finish drawn on a full-screen quad: vignette, faint chromatic fringing
// at the edges and fine multiplicative film grain (keeps blacks black).
shader_type spatial;
render_mode unshaded, depth_test_disabled, fog_disabled, cull_disabled, shadows_disabled;
uniform sampler2D screen : hint_screen_texture, filter_linear;
uniform float vignette = 0.45;
uniform float grain = 0.06;
uniform float fringe = 0.0025;
uniform float nv = 0.0;          // night vision: 0 off, 1 on
uniform float exposure = 1.0;    // the brightness setting
uniform float grade = 1.0;       // the film grade: 0 off
uniform vec3 shadow_tint : source_color = vec3(0.86, 0.95, 1.06);  // cool shadows
uniform vec3 light_tint : source_color = vec3(1.06, 1.0, 0.9);     // warm highlights
void vertex() { POSITION = vec4(VERTEX.xy, 0.0, 1.0); }
float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void fragment() {
	vec2 uv = SCREEN_UV;
	vec2 d = uv - 0.5;
	float r2 = dot(d, d);
	vec3 c;
	c.r = texture(screen, uv - d * fringe * r2 * 8.0).r;
	c.g = texture(screen, uv).g;
	c.b = texture(screen, uv + d * fringe * r2 * 8.0).b;
	c *= exposure;
	if (nv > 0.0) {
		// Image intensifier: amplified, monochrome, a phosphor green, noisy.
		float l = dot(c, vec3(0.3, 0.59, 0.11));
		l = 1.0 - exp(-l * 9.0);
		vec3 g = vec3(0.32, 1.0, 0.42) * l;
		c = mix(c, g * 0.9, nv);
	}
	// The grade: cool shadows and warm highlights, a gentle S-curve, a touch
	// less saturation in the darks -- the look of a print, not a render.
	float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
	vec3 toned = c * mix(shadow_tint, light_tint, smoothstep(0.05, 0.6, lum));
	// The S-curve is a polynomial that turns over above 1.0 and goes negative
	// past 1.5: on an HDR highlight that drove red below green and blue, and
	// every bright warm light came out teal. Curve only the 0..1 range and
	// carry anything brighter through unchanged.
	vec3 s01 = clamp(toned, 0.0, 1.0);
	toned = mix(toned, s01 * s01 * (3.0 - 2.0 * s01) + max(toned - 1.0, vec3(0.0)), 0.18);
	toned = mix(vec3(lum), toned, mix(0.82, 1.0, smoothstep(0.0, 0.3, lum)));
	c = mix(c, toned, grade * (1.0 - nv));
	c *= 1.0 - vignette * smoothstep(0.05, 0.55, r2 * 1.6);
	float n = h(uv * vec2(1920.0, 1080.0) + fract(TIME) * 91.0) - 0.5;
	c *= 1.0 + n * (grain + nv * 0.25);
	ALBEDO = c;
}
