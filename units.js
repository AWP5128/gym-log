// Gym Log: ONE units setting for the whole app (step 136): Metric (km, kg) or Imperial (miles, pounds). It is kept on the phone under the
// name the Details screen already used (KEY.detUnit), so the choice made there carries over. Screens that show both units put the chosen
// one first; screens that show one use only the chosen one. Settings > Units and the switch on the Details screen change it.
import { load, save, KEY } from "./storage.js";

export const UNITS = [["metric", "Metric"], ["imperial", "Imperial"]];
export const getUnit = () => (load(KEY.detUnit, "metric") === "imperial" ? "imperial" : "metric");
export const setUnit = (u) => save(KEY.detUnit, u === "imperial" ? "imperial" : "metric");
export const isImperial = () => getUnit() === "imperial";
