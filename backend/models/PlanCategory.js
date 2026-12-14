const mongoose = require('mongoose');
const { slugify } = require('./Plan');

const planCategorySchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true,
    unique: true,
    maxlength: 80,
  },
  slug: {
    type: String,
    trim: true,
    unique: true,
    sparse: true,
    maxlength: 80,
  },
  description: { type: String, default: '', maxlength: 500 },
  sortOrder: { type: Number, default: 100 },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });

planCategorySchema.pre('validate', function ensureSlug(next) {
  if (!this.slug && this.name) this.slug = slugify(this.name);
  next();
});

module.exports = mongoose.model('PlanCategory', planCategorySchema);
