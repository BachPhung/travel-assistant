# Weather Lookup

An answer about weather uses live data from Open-Meteo, looked up by the answer model through two tools, rather than the weather written in the guides.

## Dependencies
- refines → [Question Answering](question-answering.md) — weather data is one more source for the same answer

## Tools
| Tool | Answers | Data |
|---|---|---|
| Forecast | Today and up to 16 days ahead (7 when no range is asked) | Per day: high and low temperature, chance of rain, rain amount, sky condition; current temperature and sky condition |
| Monthly climate | What a calendar month is usually like, for any month | Over the last 10 complete years: average daily mean temperature, coldest and warmest daily mean, average monthly rain, average days with rain |

- A place is found by name, optionally narrowed by country; the first match is used and its name and country are given with the data.
- Temperatures are in °C, rain in mm, all rounded to 0.1. Dates are local to the place.

## Using the Tools
- The model decides whether to look weather up, and may call the tools at most 3 rounds per answer; after the third it answers with what it has.
- The forecast is used for dates within the next 16 days, the monthly climate for anything later or for "usually".
- A trip question that names when (a date, a month, a season, "this weekend", "next week") gets the weather for that time and place even when the user did not ask about weather: a note of at most 3 sentences, after the main answer, of what to expect and what it means for the trip. A question with no time in it gets no unasked weather.
- When tool data and a guide disagree about weather, the tool data wins. The answer names the source as Open-Meteo, and for a forecast states its dates and that it can change.
- A failed lookup (unknown place, service down, no data within 5 seconds for the whole lookup) is reported to the model as an error; the answer says the live weather is unavailable and may fall back to the guide.
- Weather data is not stored with the thread: a reopened thread shows the answer text only.

## Streaming
- Only the final answer streams as answer text: text the model writes before deciding to call a tool is withdrawn (see [Answer Stream](answer-stream.md)). While a tool runs, the progress label is "Checking the weather…".

## Implementation Guidance
- Forecasts are cached per place and range for 30 minutes, monthly climate per place, month and years until the process restarts.
