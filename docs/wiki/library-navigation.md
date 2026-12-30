# Library navigation

## Finding references

**All references** resets the search and filters and shows the newest saves first. Choose a source in the sidebar to narrow the library. The type row shows what those sources can contain and disappears when only one type applies.

Press **⌘K** or **Ctrl K** to search the current selection. For example, open GitHub Stars and search for “TypeScript” to find matching repositories. Choose **Filters → Language** for an exact language match. **Filters → Save view** stores the search, source selection and filters together.

## Saved views

Right-click a saved view or use its **⋯** button to **Rename**, **Edit filters** or **Delete** it. With the view focused, press **Shift+F10** to open the same menu. Renaming keeps the view’s URL. Deleting a view requires confirmation and leaves its items in the library.

**Edit filters** loads the original search and filters into the library controls. Adjust them and preview the results, then choose **Save changes** or **Cancel**. Cancel returns to the previous page with its temporary filters intact.

Open a saved view from the sidebar to search within it. For example, if **prompt** saves a search for “prompt”, choosing **Posts** keeps the title **prompt** and shows only matching posts. Typing “blue” in **Search prompt** requires both terms. Clearing the search keeps Posts selected. Clicking **prompt** again resets all temporary filters.

Each view has a permanent ID. Its URL carries that ID and any temporary filters, so Back and reload restore the selection. Running the same search manually stays in All references. Two views with identical rules keep their own names. Saving again under the same name updates the rules and keeps the ID. Choosing a source or All references leaves the view.

## Combining sources

- Click one source to open it. A compatible content type, search text and personal tag stay active.
- Use ⌘-click or Ctrl-click to add or remove a source. Shift-click selects a range. On a touchscreen, tap **Select**, choose sources, then tap **Done**.
- A dot beside a source marks a restriction that applies only there. Use the × beside a filter to remove it.

For example, choose a Raindrop folder named Work › Research and add Pinterest. The results include links from that folder and Pins from every board. The type row offers **All types**, **Links** and **Images**. Choose **Images** to see just the Pins. A search or personal tag applies across both sources.

## Types and filters

| Source | Types | Controls when opened alone |
| --- | --- | --- |
| Linkding | Links | Tags and archived bookmarks |
| X | Posts, images, videos | Bookmarks and likes |
| Pinterest Archive | Images | Boards |
| Cosmos | Images, videos | Collections |
| Raindrop | Links | Folders, tags and favorites |
| YouTube | Videos | All videos, Liked and the [playlist gallery](youtube.md#playlist-gallery) |
| GitHub Stars | Repositories | Language, topic and repository status |
| Local | Based on the origins of retained items | Shared filters |

An X post with a video appears in both Posts and Videos and counts once in All types. Link thumbnails and repository artwork are previews. **Hidden only** shows items you hid in Hyperboard. It is separate from Linkding's archived bookmarks and the archive status set by a repository maintainer.

Direct [Pinterest sign-in](pinterest.md) checks access. The Pinterest source in the library uses the separate archive connection.

## Tags and folders

**My tags** opens a searchable list of tags you added in Hyperboard. Linkding and Raindrop each have a separate tag picker above their results. GitHub topics stay with repositories. Two tags with the same spelling can have different origins. Opening Pinterest with a personal /design tag active shows only the Pins you tagged.

Raindrop folders appear as cards above the bookmarks. Each card shows its subfolders or its two newest bookmarks. Open cards to go deeper and use the path to go back. Collapse **Folders** to keep bookmarks at the top. Hyperboard remembers this for that user on the device. Cards are hidden while searching or filtering.

Cards were chosen over a chip row, path menus and columns in a prototype review on December 30, 2026. Previous and next folder buttons were left out as unnecessary.

Inside a folder, the first card is outlined, names the parent and goes up one level. It also appears in folders without subfolders, where there is no **Folders** heading to collapse. This was chosen on December 30, 2026 over an arrow beside the path, the folder name as the page title and a back button replacing the path.

Opening and closing **Folders** moves the cards row by row while the bookmarks slide with them. Closing is quicker than opening, a second click turns back partway, and reduced motion makes it instant. This was chosen on December 30, 2026 over a roll-up, gathering into the button and shrinking to a line of names. It is separate from the sidebar's animation.

Use **Find folder** to search the Raindrop folder tree by name or path. Matching paths distinguish folders with the same name. **Include subfolders** is the initial setting. Hyperboard remembers the last choice for that user on the device. **This folder only** shows direct saves.

## Top row

The sidebar's top row and the page header share one center line, and the header is 48px tall on every page. Controls in the row use the `--control` height and new ones should too. Long titles shorten, then search narrows. The sidebar button keeps its size and height whether the sidebar is open or closed, so it slides in a straight line. On phones, search moves to a second line and controls are larger.

This was chosen on December 30, 2026 over a 44px header, a bar across the whole window and a page that runs to the window edge.

Opening or closing the sidebar takes 280ms. The page takes its final layout at once and items in view move there, so the board is laid out only once. Cards that change column fade instead of crossing the board. Clicking again reverses from the current position. With reduced motion turned on, the change is instant.

## Filter row

Types, pickers, the folder path and active filters share one row below the header. It hides while scrolling down and returns after a short scroll up, when it receives keyboard focus or near the top. It stays while a picker is open. One line always closes the pinned area: under the row when it shows, or under the header when it doesn't. On phones the row is a single line that scrolls sideways. Raindrop folder cards and the Bin notice scroll away with the page.

This was chosen on December 30, 2026 over an always pinned row, a button in the header and a floating bar.

## Card style

Items with pictures have three styles: **Image only**, **Labels** (a short title on the picture) and **Details** (text below the picture, adapted to each source). Image only is the initial default.

Settings has one default and an optional exception for All references, Linkding, X, Cosmos and Raindrop. Choosing the default's own style returns a source to following it. Changing the default never changes an exception. The switch beside Filters edits the page being viewed. Saved views and combined sources use the All references style. The choice is stored on the device. GitHub and YouTube always show details.

Labels and Details were both kept after a prototype review on December 30, 2026. A second review chose the settings grid over sample cards, an exceptions list and a live preview.

## Raindrop previews

Raindrop supplies a cover link for most bookmarks, but many of those links have expired. Hyperboard tries the cover first, then the preview image the bookmarked page declares for itself. Images smaller than 200 × 100 are skipped because icons look worse than a text card. Previews are stored locally, so they remain if the site later disappears.

Some cards stay text only. Shadertoy refuses automated requests, and deleted YouTube videos have no thumbnail. Do not work around a site's refusal.

## Verification

The five design reviews used a simulated library with all six services, Local copies and saved views. The combined-source regression tests in `test/navigation-browser.js` use synthetic data. Run `npm run test:browser` to check the sidebar, type row, same-name tags, folder paths, saved views, keyboard shortcuts and touch selection. Existing URLs and views using `tag` and `media` keep their original matching rules.
