# The INDIRECTION form, which is what templates-genesis/top-down/Makefile
# uses and what the marker was blind to until the Prompt 32-33 audit: the
# -f and the filename are assembled into a variable here, and the $(MAKE)
# that consumes them below names neither.
GEN_ARGS = -f $(GDK)/makefile.gen

release:
	$(MAKE) $(GEN_ARGS) release
