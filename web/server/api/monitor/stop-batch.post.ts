import { stopTasksHandler } from '../../tasks/engine/handlers'
import { stockService } from '../../tasks/kinds'

export default stopTasksHandler(stockService)
