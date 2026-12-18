import { home } from "../src/List.ts"
// A story is given / when / then against the real model, in memory.
// It fails on any event or rejection it didn't expect.
import { Story } from "@alchemy.run/domain/Story"
import { assert, it } from "@effect/vitest"
import { AddTodo, TodoAdded, TodoIdTaken } from "../src/AddTodo.command.ts"
import { TodoCleared } from "../src/ClearTodo.command.ts"
import { CurrentActor } from "../src/CurrentActor.context.ts"
import { MarkTodo, TodoMarked } from "../src/MarkTodo.command.ts"
import { NotYours } from "../src/NotYours.rejection.ts"
import { RecentHistory } from "../src/RecentHistory.query.ts"
import { RemoveTodo, TodoRemoved } from "../src/RemoveTodo.command.ts"
import { Todo } from "../src/Todo.aggregate.ts"
import { TodoId } from "../src/Todo.id.ts"
import { allTodos, TodoList } from "../src/TodoList.view.ts"
import { TodoNotFound } from "../src/TodoNotFound.rejection.ts"
import { alex, modelStory, sam } from "../src/testing.ts"

const story = modelStory()
const milk = Todo.ref(TodoId.make("milk"))
const eggs = Todo.ref(TodoId.make("eggs"))

// Stands in for the Session middleware: the commands after it are sent by...
const asSam = Story.provide(CurrentActor, { name: sam })
const asAlex = Story.provide(CurrentActor, { name: alex })

const added = new TodoAdded({ list: home, title: "buy milk", by: sam })

it.effect("adding and ticking off a todo shows up in the list", () =>
  story(
    asSam,
    Story.when(new AddTodo({ id: milk.id, title: "buy milk" })),
    Story.then(milk, added),
    Story.when(new MarkTodo({ id: milk.id, done: true })),
    Story.then(milk, new TodoMarked({ list: home, done: true, title: "buy milk", by: sam })),
    Story.view(TodoList, allTodos, {
      todos: [{ id: milk.id, title: "buy milk", done: true, owner: sam, offeredTo: null }]
    })
  )
)

it.effect("ticking a ticked todo records nothing", () =>
  story(
    Story.given(
      milk,
      added,
      new TodoMarked({ list: home, done: true, title: "buy milk", by: sam })
    ),
    asSam,
    Story.when(new MarkTodo({ id: milk.id, done: true })),
    Story.then(milk)
  )
)

it.effect("an id can only be used once", () =>
  story(
    Story.given(milk, added),
    asAlex,
    Story.when(new AddTodo({ id: milk.id, title: "buy oat milk" })),
    Story.rejected(new TodoIdTaken())
  )
)

it.effect("only its owner can tick a todo off or remove it", () =>
  story(
    Story.given(milk, added),
    asAlex,
    Story.when(new MarkTodo({ id: milk.id, done: true })),
    Story.rejected(new NotYours()),
    Story.when(new RemoveTodo({ id: milk.id })),
    Story.rejected(new NotYours()),
    Story.then(milk)
  )
)

it.effect("a removed todo leaves the list and can't be touched again", () =>
  story(
    Story.given(milk, added),
    Story.given(eggs, new TodoAdded({ list: home, title: "buy eggs", by: alex })),
    asSam,
    Story.when(new RemoveTodo({ id: milk.id })),
    Story.then(milk, new TodoRemoved({ list: home, title: "buy milk", by: sam })),
    Story.view(TodoList, allTodos, {
      todos: [{ id: eggs.id, title: "buy eggs", done: false, owner: alex, offeredTo: null }]
    }),
    Story.when(new MarkTodo({ id: milk.id, done: true })),
    Story.rejected(new TodoNotFound())
  )
)

it.effect("every change lands in the history with who made it, newest first", () =>
  story(
    asSam,
    Story.when(new AddTodo({ id: milk.id, title: "buy milk" })),
    Story.then(milk, added),
    Story.when(new MarkTodo({ id: milk.id, done: true })),
    Story.then(milk, new TodoMarked({ list: home, done: true, title: "buy milk", by: sam })),
    Story.when(new RemoveTodo({ id: milk.id })),
    Story.then(milk, new TodoRemoved({ list: home, title: "buy milk", by: sam })),
    Story.query(RecentHistory, {}, (history) =>
      assert.deepStrictEqual(
        history.entries.map((entry) => `${entry.by} ${entry.change}: ${entry.title}`),
        ["sam removed: buy milk", "sam ticked off: buy milk", "sam added: buy milk"]
      )
    )
  )
)

// A story has its own clock, so these don't really wait.
const tick = [
  asSam,
  Story.when(new MarkTodo({ id: milk.id, done: true })),
  Story.then(milk, new TodoMarked({ list: home, done: true, title: "buy milk", by: sam }))
] as const

const untick = [
  asSam,
  Story.when(new MarkTodo({ id: milk.id, done: false })),
  Story.then(milk, new TodoMarked({ list: home, done: false, title: "buy milk", by: sam }))
] as const

it.effect("a ticked todo clears itself after 10 seconds", () =>
  story(
    Story.given(milk, added),
    ...tick,
    Story.advance("9 seconds"),
    Story.then(milk),
    Story.advance("1 second"),
    Story.then(milk, new TodoCleared({ list: home, title: "buy milk" })),
    Story.view(TodoList, allTodos, { todos: [] })
  )
)

it.effect("unticking in time keeps it", () =>
  story(
    Story.given(milk, added),
    ...tick,
    Story.advance("6 seconds"),
    ...untick,
    Story.advance("1 hour"),
    Story.then(milk),
    Story.view(TodoList, allTodos, {
      todos: [{ id: milk.id, title: "buy milk", done: false, owner: sam, offeredTo: null }]
    })
  )
)

it.effect("ticking again starts a fresh 10 seconds", () =>
  story(
    Story.given(milk, added),
    ...tick,
    Story.advance("6 seconds"),
    ...untick,
    ...tick,
    // The first tick's 10 seconds are up, but that clock was stopped.
    Story.advance("6 seconds"),
    Story.then(milk),
    Story.advance("4 seconds"),
    Story.then(milk, new TodoCleared({ list: home, title: "buy milk" }))
  )
)
