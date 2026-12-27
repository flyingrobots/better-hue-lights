// The MCP server and the command line look for the web server and for the paired bridge's keys before they do anything. A test must
// not find real ones, because their lamps are in somebody's home. So every test, and every program that a test starts, looks at a
// port that nothing uses and in a folder that cannot exist.
process.env.BETTER_HUE_LIGHTS_URL = "http://127.0.0.1:9";
process.env.XDG_CONFIG_HOME = "/dev/null/no-real-keys";
