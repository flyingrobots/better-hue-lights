/** For a program that a test starts. Without the address from the test, it could find the web server of this machine. */
export function needServerUrl(): void {
  if (process.env.BETTER_HUE_LIGHTS_URL === undefined) throw new Error("the test has to pass BETTER_HUE_LIGHTS_URL on");
}
